/**
 * ============================================================
 * FILE: src/components/report/__tests__/printCssAndIsolation.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests for CapeWise global print CSS, A4 pageStyle
 *   builders, ConfidenceBadge print tokens, PropertyPDFReport / DealMemoPDFReport
 *   pagination guards, and FeasibilityDossierExportModal print isolation.
 *
 * RESPONSIBILITIES:
 *   - Verify src/index.css defines @page A4 defaults, @media print .dark resets,
 *     print-color-adjust exact rules, and reusable pagination guard utilities
 *   - Verify buildA4PrintPageStyle includes A4 margins, light-mode token resets,
 *     exact color adjust, and conditional advisory preview watermark
 *   - Verify ConfidenceBadge emits light-mode print classes and print-exact
 *   - Verify PropertyPDFReport and DealMemoPDFReport apply pagination guards
 *     on headings, cards, table rows, and the IC sign-off block without Recharts
 *   - Verify ParcelPrintReportController and DealDossierDrawer pass A4 pageStyle
 *   - Verify FeasibilityDossierExportModal isolates its printable dossier sheet
 *     via useReactToPrint, hides modal chrome, unclips 90vh dialog, and toggles
 *     the advisory watermark based on entitlement
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting all three browser-print report workflows.
 *
 * KEY ELEMENTS:
 *   - Static CSS contract checks against src/index.css
 *   - Pure unit tests for buildA4PrintPageStyle / A4_PRINT_PAGE_STYLE
 *   - React SSR / JSDOM rendering assertions for ConfidenceBadge,
 *     PropertyPDFReport, DealMemoPDFReport, and FeasibilityDossierExportModal
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - react, react-dom/server, react-dom/client, jsdom
 *   - @/utils/printStyles, @/components/ui/ConfidenceBadge,
 *     @/components/report/PropertyPDFReport, @/components/deals/dossier/DealMemoPDFReport,
 *     @/components/planning/permitwise/FeasibilityDossierExportModal
 *
 * DATA FLOW:
 *   Input: fixture parcels, deals, and compiled feasibility dossiers
 *   Output: assertions on CSS rules, rendered markup, and print isolation attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive test suite for global print CSS and modal
 *     print isolation across all three report surfaces.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { A4_PRINT_PAGE_STYLE, buildA4PrintPageStyle } from '@/utils/printStyles';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { DataConfidenceTier } from '@/types/confidence';
import { PropertyPDFReport } from '@/components/report/PropertyPDFReport';
import { DealMemoPDFReport } from '@/components/deals/dossier/DealMemoPDFReport';
import { FeasibilityDossierExportModal } from '@/components/planning/permitwise/FeasibilityDossierExportModal';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { auth } from '@/lib/firebase';
import type { DealRecord } from '@/types/domain';
import type { ErfRecord } from '@/types/spatial';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');

const SAMPLE_DEAL: DealRecord = {
  id: 'deal-print-001',
  projectName: 'Sea Point Promenade Redevelopment',
  parcelId: 'ERF-1420',
  address: '44 Beach Rd, Sea Point',
  stage: 'site_analysis',
  priority: 'High',
  value: 18500000,
  notes: 'MU2 mixed-use parcel',
  ownerUid: 'analyst-print',
  tenantId: 'tenant-print',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  evidenceDossier: {
    capturedAt: '2026-12-20T00:00:00.000Z',
    capturedByUid: 'analyst-print',
    parcelId: 'ERF-1420',
    snapshotVersion: '1.0',
    coordinates: [18.3891, -33.9175],
    statutoryUnderwriting: {
      valuationZar: 18500000,
      valuationTier: DataConfidenceTier.VERIFIED,
      rateFactor: 0.006344,
      taxableValuationZar: 18500000,
      rebateDeductionZar: 0,
      monthlyRatesZar: 9780,
      fixedWaterTariffZar: 420,
      fixedElectricityServiceZar: 890,
      fixedRefuseChargeZar: 310,
      totalMonthlyMunicipalCostZar: 11400,
      formulaReference: 'CoCT 2025/26 General Valuation Tariff',
      fiscalYear: '2025/26',
    },
    spatialFindings: [
      {
        id: 'finding-1',
        title: 'Coastal Management Line Proximity',
        source: 'CoCT Coastal Setback Layer',
        tier: DataConfidenceTier.VERIFIED,
        details: 'Parcel sits outside the 100-year coastal erosion setback.',
        timestamp: '2026-12-20T00:00:00.000Z',
      },
      {
        id: 'finding-2',
        title: 'Estimated Bulk Yield Uplift',
        source: 'DMS 2015 Parametric Model',
        tier: DataConfidenceTier.ESTIMATED,
        details: 'Preliminary bulk uplift subject to site survey.',
        timestamp: '2026-12-20T00:00:00.000Z',
      },
    ],
    dueDiligenceChecklist: [
      {
        id: 'dd-1',
        category: 'legal',
        title: 'Deeds Office Title Deed',
        status: 'verified',
        notes: 'No restrictive title conditions.',
      },
      {
        id: 'dd-2',
        category: 'statutory',
        title: 'Official Zoning Certificate',
        status: 'pending',
        notes: 'Awaiting CoCT stamp.',
      },
    ],
  },
};

const SAMPLE_ERF: ErfRecord = {
  id: 'erf-1420-seapoint',
  propertyId: 'C01600070000142000000',
  erfNumber: '1420',
  suburb: 'Sea Point',
  allotmentArea: 'Sea Point',
  zoning: 'GR4',
  areaSqm: 920,
  center: { lng: 18.3891, lat: -33.9175 },
  properties: {
    ERF_NO: '1420',
    SUBURB: 'Sea Point',
    ZONING: 'GR4',
    REGISTERED_OWNER: 'Print Verification Trust',
  },
};

test('1. src/index.css defines @page A4 defaults, @media print .dark light-mode resets, exact color adjust, and pagination utilities', () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');

  assert.match(css, /@page\s*\{[^}]*size:\s*A4\b/s, 'src/index.css must declare @page A4 size');
  assert.match(css, /@page\s*\{[^}]*margin:\s*12mm/s, 'src/index.css must declare @page margins');
  assert.match(css, /@utility\s+print-exact\b/, 'src/index.css must define @utility print-exact');
  assert.match(css, /@utility\s+print-avoid-break\b/, 'src/index.css must define @utility print-avoid-break');
  assert.match(css, /@utility\s+print-keep-with-next\b/, 'src/index.css must define @utility print-keep-with-next');

  const printBlockIdx = css.indexOf('@media print');
  assert.ok(printBlockIdx !== -1, 'src/index.css must define an @media print block');
  const printBlock = css.slice(printBlockIdx);

  assert.match(printBlock, /html\.dark/, '@media print must override html.dark');
  assert.match(printBlock, /--surface-50:\s*#F8FAFC/i, '@media print must reset --surface-50 to light mode');
  assert.match(printBlock, /--surface-900:\s*#0F172A/i, '@media print must reset --surface-900 to light mode');
  assert.match(printBlock, /--bg-canvas:\s*#FFFFFF/i, '@media print must reset --bg-canvas to white paper');
  assert.match(printBlock, /--fg-primary:\s*#0F172A/i, '@media print must reset --fg-primary to dark ink');
  assert.match(printBlock, /--state-success:\s*#15803d/i, '@media print must reset --state-success to light mode');
  assert.match(printBlock, /--state-success-bg:\s*#f0fdf4/i, '@media print must reset --state-success-bg to light mode');
  assert.match(printBlock, /--state-warning:\s*#9b5e07/i, '@media print must reset --state-warning to light mode');
  assert.match(printBlock, /--state-error:\s*#b91c1c/i, '@media print must reset --state-error to light mode');
  assert.match(printBlock, /--state-info:\s*#0369a1/i, '@media print must reset --state-info to light mode');
  assert.match(printBlock, /print-color-adjust:\s*exact/, '@media print must set print-color-adjust: exact');
  assert.match(printBlock, /-webkit-print-color-adjust:\s*exact/, '@media print must set -webkit-print-color-adjust: exact');
  assert.match(printBlock, /data-print-modal-content="true"/, '@media print must unclip print modal content');
});

test('2. buildA4PrintPageStyle emits A4 @page, light-mode token resets, exact color adjust, and conditional watermark', () => {
  assert.match(A4_PRINT_PAGE_STYLE, /@page\s*\{[^}]*size:\s*A4 portrait;/s);
  assert.match(A4_PRINT_PAGE_STYLE, /margin:\s*12mm;/);
  assert.match(A4_PRINT_PAGE_STYLE, /html\.dark/);
  assert.match(A4_PRINT_PAGE_STYLE, /print-color-adjust:\s*exact;/);
  assert.match(A4_PRINT_PAGE_STYLE, /-webkit-print-color-adjust:\s*exact;/);
  assert.doesNotMatch(A4_PRINT_PAGE_STYLE, /ADVISORY PREVIEW/, 'Default A4 pageStyle must not include advisory watermark');

  const watermarked = buildA4PrintPageStyle({ watermarkText: 'ADVISORY PREVIEW - NOT CERTIFIED' });
  assert.match(watermarked, /content:\s*"ADVISORY PREVIEW - NOT CERTIFIED"/);
});

test('3. ConfidenceBadge renders print-exact and light-mode print classes across all tiers without dark-only text leaks', () => {
  for (const [tier, expectedPrintBg] of [
    [DataConfidenceTier.VERIFIED, 'print:bg-state-success-bg'],
    [DataConfidenceTier.COMPUTED, 'print:bg-state-info-bg'],
    [DataConfidenceTier.ESTIMATED, 'print:bg-state-warning-bg'],
    [DataConfidenceTier.UNAVAILABLE, 'print:bg-muted'],
  ] as const) {
    const html = renderToStaticMarkup(React.createElement(ConfidenceBadge, { tier }));
    assert.ok(html.includes('print-exact'), `${tier} badge must include print-exact`);
    assert.ok(html.includes(expectedPrintBg), `${tier} badge must include ${expectedPrintBg}`);
    assert.ok(!html.includes('dark:text-state-'), `${tier} badge must not carry redundant dark:text-state-* override`);
  }
});

test('4. PropertyPDFReport and DealMemoPDFReport apply pagination guards and print-exact without Recharts', () => {
  const propertyHtml = renderToStaticMarkup(
    React.createElement(PropertyPDFReport, {
      properties: {
        ERF_NO: '1420',
        ALLOTMENT: 'Sea Point',
        ZONING: 'GR4',
        VALUATION_2022: 12500000,
        AREA_SQM: 920,
      },
      lngLat: [18.3891, -33.9175],
      layerId: 'parcels',
    })
  );
  assert.ok(propertyHtml.includes('print-report-root'), 'PropertyPDFReport must carry print-report-root');
  assert.ok(propertyHtml.includes('print-exact'), 'PropertyPDFReport must carry print-exact');
  assert.ok(propertyHtml.includes('print-avoid-break'), 'PropertyPDFReport must carry print-avoid-break on cards');
  assert.ok(propertyHtml.includes('print-keep-with-next'), 'PropertyPDFReport must carry print-keep-with-next on headings');

  const dealHtml = renderToStaticMarkup(React.createElement(DealMemoPDFReport, { deal: SAMPLE_DEAL }));
  assert.ok(dealHtml.includes('print-report-root'), 'DealMemoPDFReport must carry print-report-root');
  assert.ok(dealHtml.includes('print-exact'), 'DealMemoPDFReport must carry print-exact');
  assert.ok(dealHtml.includes('print-keep-with-next'), 'DealMemoPDFReport must carry print-keep-with-next on headings');
  assert.match(
    dealHtml,
    /class="[^"]*print-avoid-break[^"]*"\s+data-testid="ic-signoff-block"/,
    'Investment Committee sign-off block must carry print-avoid-break'
  );

  // Verify no Recharts imported in either report
  const propertySrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/report/PropertyPDFReport.tsx'), 'utf8');
  const dealSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/deals/dossier/DealMemoPDFReport.tsx'), 'utf8');
  assert.doesNotMatch(propertySrc, /from\s+['"]recharts['"]/);
  assert.doesNotMatch(dealSrc, /from\s+['"]recharts['"]/);

  // Verify controllers pass explicit pageStyle to useReactToPrint
  const parcelCtrlSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/report/ParcelPrintReportController.tsx'),
    'utf8'
  );
  const drawerSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/deals/dossier/DealDossierDrawer.tsx'),
    'utf8'
  );
  assert.match(parcelCtrlSrc, /pageStyle:\s*A4_PRINT_PAGE_STYLE/);
  assert.match(drawerSrc, /pageStyle:\s*A4_PRINT_PAGE_STYLE/);
});

async function withModalDom<T>(
  fn: (ctx: { container: HTMLDivElement; document: Document; window: Window }) => Promise<T>
): Promise<T> {
  const dom = new JSDOM('<!doctype html><html class="dark"><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map',
  });
  const win = dom.window;
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'navigator',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'getComputedStyle',
    'MutationObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const k of keys) {
    prev.set(k, Object.getOwnPropertyDescriptor(g, k));
  }
  const defineGlobal = (key: string, value: unknown) => {
    Object.defineProperty(g, key, { value, configurable: true, writable: true });
  };
  defineGlobal('window', win);
  defineGlobal('document', win.document);
  defineGlobal('navigator', win.navigator);
  defineGlobal('EventTarget', win.EventTarget);
  defineGlobal('Event', win.Event);
  defineGlobal('CustomEvent', win.CustomEvent);
  defineGlobal('NodeFilter', win.NodeFilter);
  defineGlobal('HTMLElement', win.HTMLElement);
  defineGlobal('HTMLFormElement', win.HTMLFormElement);
  defineGlobal('SVGElement', win.SVGElement);
  defineGlobal('Element', win.Element);
  defineGlobal('Node', win.Node);
  defineGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  defineGlobal('MutationObserver', win.MutationObserver);
  defineGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  defineGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  defineGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const container = win.document.getElementById('root') as HTMLDivElement;
  try {
    return await fn({ container, document: win.document, window: win as unknown as Window });
  } finally {
    dom.window.close();
    for (const [k, desc] of prev.entries()) {
      if (desc) {
        Object.defineProperty(g, k, desc);
      } else {
        delete g[k];
      }
    }
  }
}

async function flushTicks(count = 6): Promise<void> {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test('5. FeasibilityDossierExportModal isolates printable sheet, unclips 90vh dialog, hides modal chrome, and toggles advisory watermark by entitlement', async () => {
  const modalSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/planning/permitwise/FeasibilityDossierExportModal.tsx'),
    'utf8'
  );
  assert.match(modalSrc, /useReactToPrint\(/, 'FeasibilityDossierExportModal must route printing through useReactToPrint');
  assert.doesNotMatch(modalSrc, /window\.print\(\)/, 'FeasibilityDossierExportModal must not call raw window.print()');

  const compiledDossier = await FeasibilityDossierService.generateDossier(SAMPLE_ERF, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 84,
    departuresCount: 1,
  });

  const origFetch = globalThis.fetch;
  const origCurrentUserDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');

  const renderWithEntitlement = async (entitled: boolean) => {
    Object.defineProperty(auth, 'currentUser', {
      value: {
        uid: 'print-test-user',
        email: 'analyst@capewise.co.za',
        getIdToken: async () => 'print-test-id-token',
      },
      configurable: true,
      writable: true,
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/dossier/compile')) {
        return new Response(JSON.stringify(compiledDossier), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify(
          entitled
            ? {
                entitled: true,
                entitlementSource: 'per_parcel_token',
                token: 'print-test-entitled',
                expiresAt: '2026-12-29T00:00:00.000Z',
              }
            : { entitled: false }
        ),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    await withModalDom(async ({ container, document }) => {
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: SAMPLE_ERF,
              opportunityScore: 84,
              departuresCount: 1,
            })
          );
        });
        await flushTicks();

        const dialogContent = document.querySelector('[data-print-modal-content="true"]');
        assert.ok(dialogContent, 'DialogContent must expose data-print-modal-content="true"');
        assert.ok(
          (dialogContent.getAttribute('class') || '').includes('print:max-h-none') &&
            (dialogContent.getAttribute('class') || '').includes('print:overflow-visible'),
          'DialogContent must unclip max-h-[90vh] overflow-hidden for print'
        );

        const sheet = document.querySelector('[data-print-sheet="feasibility-dossier"]');
        assert.ok(sheet, 'Isolated printable sheet container must render');
        assert.ok(
          (sheet.getAttribute('class') || '').includes('print-report-root'),
          'Printable sheet must carry print-report-root'
        );

        // Printable sheet must contain the dossier sections and NOT the modal footer buttons
        const sheetText = sheet.textContent || '';
        assert.ok(sheetText.includes('ERF 1420'), 'Printable sheet must include dossier header');
        assert.ok(sheetText.includes('1. Statutory Zoning Schedule'), 'Printable sheet must include Section 1');
        assert.ok(sheetText.includes('2. Municipal Rates Assessment'), 'Printable sheet must include Section 2');
        assert.ok(sheetText.includes('Cryptographic Integrity Seal'), 'Printable sheet must include Section 4');
        assert.equal(sheetText.includes('Print Dossier'), false, 'Printable sheet must not include modal footer buttons');

        const watermarkStyle = document.querySelector('style[data-print-watermark="advisory"]');
        if (entitled) {
          assert.equal(watermarkStyle, null, 'Entitled dossier must omit advisory preview watermark style');
          assert.equal(sheet.getAttribute('data-print-entitled'), 'true');
        } else {
          assert.ok(watermarkStyle, 'Unentitled dossier must include advisory preview watermark style');
          assert.ok(
            (watermarkStyle.textContent || '').includes('ADVISORY PREVIEW - NOT CERTIFIED'),
            'Advisory watermark must contain expected text'
          );
          assert.equal(sheet.getAttribute('data-print-entitled'), 'false');
        }
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  };

  try {
    await renderWithEntitlement(false);
    await renderWithEntitlement(true);
  } finally {
    globalThis.fetch = origFetch;
    if (origCurrentUserDesc) {
      Object.defineProperty(auth, 'currentUser', origCurrentUserDesc);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
  }
});
