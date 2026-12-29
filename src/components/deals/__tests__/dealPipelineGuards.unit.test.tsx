/**
 * ============================================================
 * FILE: src/components/deals/__tests__/dealPipelineGuards.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying structured DMS 2015 zoning handling and
 *   fail-closed guards across deal enrichment, AddDealDialog,
 *   DealDossierDrawer, DealMemoPDFReport, ExportChoiceDialog,
 *   PipelineFunnel, and DealsPage batch actions.
 *
 * RESPONSIBILITIES:
 *   - Verify free-text deal.notes never alter zoning, CoCT FY2025 rates, or netAnnualYield
 *   - Verify legacy deals without zoningCode/zoningEnvelope fall back to UNVERIFIED
 *   - Verify AddDealDialog saves structured zoningCode and sets zoningEnvelope undefined only when Unverified
 *   - Verify DealDossierDrawer and DealMemoPDFReport never fabricate General Residential 4, 15m, or 60%
 *   - Verify ExportChoiceDialog hides PDF when excluded via supportedFormats and keeps PDF by default
 *   - Verify PipelineFunnel labels fixture totals with DEMO when isUsingFixtures is true
 *   - Verify DealsPage batch map action clarifies Locate First on Map for multi-deal selection
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe regression suite for structured zoning and fail-closed deal pipeline guards.
 *
 * KEY ELEMENTS:
 *   - Pure-logic assertions on enrichDealWithStructuredZoning and resolveDossierZoningInfo
 *   - JSDOM + React 19 rendering tests for AddDealDialog, DealDossierDrawer, DealMemoPDFReport, ExportChoiceDialog, PipelineFunnel
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - ../dealZoningUtils, ../AddDealDialog, ../dossier/DealDossierDrawer, ../dossier/DealMemoPDFReport
 *   - @/components/export/ExportChoiceDialog, @/pages/app/DealsPage, @/services/SpatialComputationService
 *
 * DATA FLOW:
 *   Input: synthetic DealRecord fixtures and component props
 *   Output: assertions on enriched metrics, persisted payloads, and rendered DOM text
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created comprehensive unit tests for structured zoning and fail-closed deal pipeline guards.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/dealPipelineGuards.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AddDealDialog } from '../AddDealDialog';
import { DealDossierDrawer } from '../dossier/DealDossierDrawer';
import { DealMemoPDFReport } from '../dossier/DealMemoPDFReport';
import {
  enrichDealWithStructuredZoning,
  resolveDossierZoningInfo,
  UNVERIFIED_ZONING_CODE,
} from '../dealZoningUtils';
import { ExportChoiceDialog } from '@/components/export/ExportChoiceDialog';
import { PIPELINE_STAGES, PipelineFunnel } from '@/pages/app/DealsPage';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { DataConfidenceTier } from '@/types/confidence';
import type { DealEvidenceDossier, DealRecord } from '@/types/domain';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

function setControlValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const win = el.ownerDocument.defaultView as Window & typeof globalThis;
  const proto =
    el.tagName === 'TEXTAREA'
      ? win.HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
        ? win.HTMLSelectElement.prototype
        : win.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

function TestProviders({ children }: { children: React.ReactNode }) {
  return React.createElement(
    AuthContext.Provider,
    { value: { user: null } as never },
    React.createElement(
      WorkspaceContext.Provider,
      { value: { activeProject: null } as never },
      React.createElement(MemoryRouter, { initialEntries: ['/app/deals'] }, children),
    ),
  );
}

test('enrichDealWithStructuredZoning keeps SR1 and residential CoCT FY2025 rates despite trigger words in notes', () => {
  const cleanDeal: DealRecord = {
    id: 'deal-sr1-clean',
    parcelId: 'Erf 101',
    projectName: 'Newlands Cottage',
    stage: 'valuation',
    priority: 'Medium',
    value: 5_000_000,
    zoningCode: 'SR1',
    notes: 'Quiet suburban street.',
    ownerUid: 'u1',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  const noisyNotesDeal: DealRecord = {
    ...cleanDeal,
    id: 'deal-sr1-noisy',
    notes: 'Discussed with municipal agent about multi-party stage agreement, garage, community, and commercial outlook.',
  };

  const cleanEnriched = enrichDealWithStructuredZoning(cleanDeal);
  const noisyEnriched = enrichDealWithStructuredZoning(noisyNotesDeal);
  const expectedCoct = SpatialComputationService.computeValuationMatrix(5_000_000, 'SR1', '2025');

  assert.equal(expectedCoct.isCommercial, false);
  assert.equal(noisyEnriched.zoning, 'SR1');
  assert.equal(noisyEnriched.floorFactor, 1.0);
  assert.equal(noisyEnriched.monthlyRatesZar, expectedCoct.monthlyPropertyRatesZar);
  assert.equal(noisyEnriched.monthlyRatesZar, cleanEnriched.monthlyRatesZar);
  assert.equal(noisyEnriched.netAnnualYield, cleanEnriched.netAnnualYield);
});

test('enrichDealWithStructuredZoning falls back to UNVERIFIED for legacy deals without structured zoning and preserves GB1', () => {
  const legacyDeal: DealRecord = {
    id: 'deal-legacy',
    parcelId: 'Erf 202',
    projectName: 'Legacy Deal',
    stage: 'lead',
    value: 4_000_000,
    notes: 'MU2 mixed-use GB5 commercial AG agriculture municipal agent agreement',
    ownerUid: 'u1',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  const legacyEnriched = enrichDealWithStructuredZoning(legacyDeal);
  assert.equal(legacyEnriched.zoning, UNVERIFIED_ZONING_CODE);
  assert.equal(legacyEnriched.floorFactor, 0);

  const gb1Deal: DealRecord = {
    ...legacyDeal,
    id: 'deal-gb1',
    zoningCode: 'GB1',
    notes: 'Standard retail strip',
  };
  const gb1Enriched = enrichDealWithStructuredZoning(gb1Deal);
  const expectedGb1Coct = SpatialComputationService.computeValuationMatrix(4_000_000, 'GB1', '2025');
  assert.equal(gb1Enriched.zoning, 'GB1');
  assert.equal(gb1Enriched.floorFactor, 1.5);
  assert.equal(expectedGb1Coct.isCommercial, true);
  assert.equal(gb1Enriched.monthlyRatesZar, expectedGb1Coct.monthlyPropertyRatesZar);
});

test('AddDealDialog saves structured zoningCode and sets zoningEnvelope undefined only when Unverified', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);
  const capturedPayloads: Array<Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>> = [];

  try {
    // 1. Submit with explicit structured zoningCode (SR1) and trigger words in notes
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(AddDealDialog, {
            isOpen: true,
            onClose: () => {},
            onCreateDeal: async (payload) => {
              capturedPayloads.push(payload);
              return 'deal-sr1';
            },
          }),
        ),
      );
    });

    const doc = dom.window.document;
    const projectInput = doc.getElementById('modal-deal-projectName') as HTMLInputElement;
    const parcelInput = doc.getElementById('modal-deal-parcelId') as HTMLInputElement;
    const zoningSelect = doc.getElementById('modal-deal-zoningCode') as HTMLSelectElement;
    const valueInput = doc.getElementById('modal-deal-value') as HTMLInputElement;
    const notesInput = doc.getElementById('modal-deal-notes') as HTMLTextAreaElement;

    assert.ok(zoningSelect, 'structured DMS 2015 zoning selector should render');
    assert.equal(zoningSelect.value, '', 'default manual zoning should be Unverified');

    await act(async () => {
      setControlValue(projectInput, 'Rondebosch Residence');
      setControlValue(parcelInput, 'Erf 501');
      setControlValue(zoningSelect, 'SR1');
      setControlValue(valueInput, '4500000');
      setControlValue(notesInput, 'Commercial business mixed-use municipal agent agreement');
    });

    // Live underwriting must stay Residential (not flipped to Commercial by notes)
    assert.match(doc.body.textContent ?? '', /Residential SR\/GR/);
    assert.doesNotMatch(doc.body.textContent ?? '', /Commercial \/ Business/);

    const form = doc.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(capturedPayloads.length, 1);
    assert.equal(capturedPayloads[0].zoningCode, 'SR1');
    assert.equal(capturedPayloads[0].capRate, undefined, 'AddDealDialog must not hardcode capRate: 8.5');
    const firstDossier = capturedPayloads[0].evidenceDossier as DealEvidenceDossier | undefined;
    assert.ok(firstDossier?.zoningEnvelope, 'verified selection should persist zoningEnvelope');
    assert.equal(firstDossier?.zoningEnvelope?.zoningCode, 'SR1');

    // 2. Submit with Unverified zoning — zoningEnvelope must be undefined
    await act(async () => {
      setControlValue(zoningSelect, '');
    });

    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(capturedPayloads.length, 2);
    assert.equal(capturedPayloads[1].zoningCode, undefined);
    const secondDossier = capturedPayloads[1].evidenceDossier as DealEvidenceDossier | undefined;
    assert.equal(secondDossier?.zoningEnvelope, undefined);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer and DealMemoPDFReport show unverified zoning notice and never render General Residential 4, 15m, or 60% when zoningEnvelope is absent', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const dealWithoutEnvelope: DealRecord = {
    id: 'deal-no-envelope',
    parcelId: 'Erf 777',
    projectName: 'Unverified Parcel Deal',
    address: '10 Main Rd, Observatory',
    zoningCode: 'SR1',
    stage: 'site_analysis',
    priority: 'High',
    value: 6_200_000,
    notes: 'Pending municipal zoning certificate',
    ownerUid: 'analyst-1',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  const resolved = resolveDossierZoningInfo(dealWithoutEnvelope);
  assert.equal(resolved.isVerified, false);
  assert.equal(resolved.zoningCode, 'SR1');
  assert.equal(resolved.floorFactor, null);
  assert.equal(resolved.maxHeightMeters, null);
  assert.equal(resolved.maxCoveragePercent, null);
  assert.deepEqual(resolved.primaryPermittedUses, []);

  try {
    // 1. Check DealMemoPDFReport directly
    await act(async () => {
      root.render(React.createElement(DealMemoPDFReport, { deal: dealWithoutEnvelope }));
    });

    const memoText = container.textContent ?? '';
    assert.match(memoText, /Unverified Zoning Envelope/i);
    assert.match(memoText, /Unavailable/);
    assert.doesNotMatch(memoText, /General Residential 4/);
    assert.doesNotMatch(memoText, /\b15m\b/);
    assert.doesNotMatch(memoText, /\b60%\b/);

    // 2. Check DealDossierDrawer Zoning & Rights tab
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(DealDossierDrawer, {
            deal: dealWithoutEnvelope,
            isOpen: true,
            onClose: () => {},
          }),
        ),
      );
    });

    const doc = dom.window.document;
    const tabs = Array.from(doc.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    const zoningTab = tabs.find((el) => /Zoning & Rights/i.test(el.textContent ?? ''));
    assert.ok(zoningTab, 'Zoning & Rights tab should render');

    await act(async () => {
      zoningTab.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      zoningTab.click();
    });

    const drawerText = doc.body.textContent ?? '';
    assert.match(drawerText, /Unverified Zoning Envelope/i);
    assert.match(drawerText, /Unavailable/);
    assert.doesNotMatch(drawerText, /General Residential 4/);
    assert.doesNotMatch(drawerText, /\b15m\b/);
    assert.doesNotMatch(drawerText, /\b60%\b/);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('ExportChoiceDialog hides PDF when excluded via supportedFormats and keeps PDF by default', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(ExportChoiceDialog, {
          isOpen: true,
          onClose: () => {},
          onConfirm: () => {},
          datasetLabel: 'Deal Pipeline',
          fullCount: 6,
          filteredCount: 6,
          selectedCount: 0,
          supportedFormats: ['csv', 'geojson', 'dxf', 'json'],
        }),
      );
    });

    const buttonsWithoutPdf = (
      Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
    ).map((b) => (b.textContent ?? '').trim());
    assert.equal(
      buttonsWithoutPdf.some((t) => /\bPDF\b/.test(t)),
      false,
      'PDF button must not render when supportedFormats excludes pdf',
    );
    assert.equal(buttonsWithoutPdf.some((t) => /\bCSV\b/.test(t)), true);
    assert.equal(buttonsWithoutPdf.some((t) => /\bGeoJSON\b/.test(t)), true);
    assert.equal(buttonsWithoutPdf.some((t) => /\bDXF\b/.test(t)), true);
    assert.equal(buttonsWithoutPdf.some((t) => /\bJSON\b/.test(t)), true);

    // Default (no supportedFormats prop) must still render PDF for CadastreDataTableModal
    await act(async () => {
      root.render(
        React.createElement(ExportChoiceDialog, {
          isOpen: true,
          onClose: () => {},
          onConfirm: () => {},
          datasetLabel: 'Cadastre Parcels',
          fullCount: 6,
          filteredCount: 6,
          selectedCount: 0,
        }),
      );
    });

    const buttonsDefault = (
      Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
    ).map((b) => (b.textContent ?? '').trim());
    assert.equal(
      buttonsDefault.some((t) => /\bPDF\b/.test(t)),
      true,
      'PDF button must remain visible when supportedFormats is omitted',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('PipelineFunnel labels fixture counts and totals with DEMO when isUsingFixtures is true', async () => {
  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const fixtureDeals = [
    {
      id: 'deal-1',
      parcelId: 'wcgp-1',
      projectName: 'Demo Deal',
      stage: 'lead' as const,
      value: 78_950_000,
      monthlyRatesZar: 1000,
      ownerUid: 'system',
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    },
  ];

  try {
    await act(async () => {
      root.render(
        React.createElement(PipelineFunnel, {
          stages: PIPELINE_STAGES,
          enrichedDeals: fixtureDeals,
          isUsingFixtures: true,
        }),
      );
    });

    const demoText = container.textContent ?? '';
    assert.match(demoText, /\bDEMO\b/);
    assert.match(demoText, /DEMO total/);

    await act(async () => {
      root.render(
        React.createElement(PipelineFunnel, {
          stages: PIPELINE_STAGES,
          enrichedDeals: fixtureDeals,
          isUsingFixtures: false,
        }),
      );
    });

    const prodText = container.textContent ?? '';
    assert.doesNotMatch(prodText, /\bDEMO\b/);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealsPage source enforces batch Locate First on Map label and removes PDF-to-JSON fallback', () => {
  const dealsPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/DealsPage.tsx'),
    'utf8',
  );

  assert.ok(
    dealsPageSrc.includes("Locate First on Map"),
    'DealsPage batch action bar must clarify Locate First on Map when multiple deals are selected',
  );
  assert.ok(
    dealsPageSrc.includes("supportedFormats={DEAL_EXPORT_FORMATS}"),
    'DealsPage must pass supportedFormats allowlist excluding PDF to ExportChoiceDialog',
  );
  assert.equal(
    dealsPageSrc.includes("PDF not applicable to deals"),
    false,
    'DealsPage must not silently download JSON on PDF export',
  );
  assert.equal(
    dealsPageSrc.includes("notesLower.includes"),
    false,
    'DealsPage must not infer zoning from free-text deal notes',
  );
});

test('enrichDealWithStructuredZoning fails closed to netAnnualYield: null when underwritingIncomeSchedule is absent and computes exact NOI yield when present', () => {
  const noScheduleDeal: DealRecord = {
    id: 'deal-no-noi',
    parcelId: 'Erf 801',
    projectName: 'No NOI Schedule Deal',
    stage: 'lead',
    value: 10_000_000,
    zoningCode: 'UNVERIFIED',
    ownerUid: 'u1',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  const enrichedNoSchedule = enrichDealWithStructuredZoning(noScheduleDeal);
  assert.equal(enrichedNoSchedule.netAnnualYield, null);
  assert.equal('capRate' in enrichedNoSchedule, false);

  const coct = SpatialComputationService.computeValuationMatrix(10_000_000, 'MU2', '2025');
  const annualRates = coct.monthlyPropertyRatesZar * 12;
  const withScheduleDeal: DealRecord = {
    ...noScheduleDeal,
    id: 'deal-with-noi',
    zoningCode: 'MU2',
    evidenceDossier: {
      snapshotVersion: '1.0',
      capturedAt: '2026-12-27T00:00:00.000Z',
      capturedByUid: 'u1',
      parcelId: 'Erf 801',
      statutoryUnderwriting: {
        valuationZar: 10_000_000,
        valuationTier: DataConfidenceTier.VERIFIED,
        rateFactor: coct.band.commercialRateFactor,
        taxableValuationZar: coct.taxableValueZar,
        rebateDeductionZar: coct.exemptValueZar,
        monthlyRatesZar: coct.monthlyPropertyRatesZar,
        fixedWaterTariffZar: coct.monthlyWaterBaseZar,
        fixedElectricityServiceZar: coct.monthlyElectricityBaseZar,
        fixedRefuseChargeZar: coct.monthlyRefuseBaseZar,
        totalMonthlyMunicipalCostZar: coct.totalMonthlyUtilityEstimateZar,
        formulaReference: 'CoCT MPRA FY2025',
        fiscalYear: 'FY2025',
      },
      underwritingIncomeSchedule: {
        grossAnnualRentZar: 1_000_000,
        incomeBasis: 'actual_lease',
        vacancyRatePercent: 5,
        annualMunicipalRatesZar: annualRates,
        annualLeviesZar: 60_000,
        annualInsuranceZar: 20_000,
        annualRepairsZar: 30_000,
        annualManagementFeesZar: 40_000,
      },
      spatialFindings: [],
      dueDiligenceChecklist: [],
    },
  };

  const enrichedWithSchedule = enrichDealWithStructuredZoning(withScheduleDeal);
  const expectedNoi = 1_000_000 * 0.95 - (annualRates + 60_000 + 20_000 + 30_000 + 40_000);
  const expectedYield = Number.parseFloat(((expectedNoi / 10_000_000) * 100).toFixed(1));
  assert.equal(enrichedWithSchedule.netAnnualYield, expectedYield);
});

test('DealDossierDrawer toggles checklist to self_attested without document and promotes to document_backed with primary-source metadata', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const updates: Array<Partial<DealRecord>> = [];
  const dealWithChecklist: DealRecord = {
    id: 'deal-dd-attest',
    parcelId: 'Erf 905',
    projectName: 'Sea Point Commercial',
    address: '88 Main Rd, Sea Point',
    stage: 'due_diligence',
    priority: 'High',
    value: 10_000_000,
    ownerUid: 'analyst-9',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    attachments: [
      {
        id: 'att-deed-1',
        name: 'title-deed-erf-905.pdf',
        url: 'https://example.com/title-deed-erf-905.pdf',
        type: 'application/pdf',
        uploadedAt: '2026-12-27T00:00:00.000Z',
      },
    ],
    evidenceDossier: {
      snapshotVersion: '1.0',
      capturedAt: '2026-12-27T00:00:00.000Z',
      capturedByUid: 'analyst-9',
      parcelId: 'Erf 905',
      statutoryUnderwriting: {
        valuationZar: 10_000_000,
        valuationTier: DataConfidenceTier.VERIFIED,
        rateFactor: 0.007154,
        taxableValuationZar: 9_550_000,
        rebateDeductionZar: 450_000,
        monthlyRatesZar: 5_693.39,
        fixedWaterTariffZar: 310,
        fixedElectricityServiceZar: 495,
        fixedRefuseChargeZar: 225,
        totalMonthlyMunicipalCostZar: 6_723.39,
        formulaReference: 'CoCT MPRA FY2025',
        fiscalYear: 'FY2025',
      },
      spatialFindings: [],
      dueDiligenceChecklist: [
        {
          id: 'dd-title',
          title: 'Deeds Office Title Deed Audit',
          category: 'legal',
          status: 'pending',
        },
      ],
    },
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(DealDossierDrawer, {
            deal: dealWithChecklist,
            isOpen: true,
            onClose: () => {},
            onUpdateDeal: async (_id, patch) => {
              updates.push(patch);
            },
          }),
        ),
      );
    });

    const doc = dom.window.document;
    // Net Yield must display Unavailable (never 8.5%)
    assert.match(doc.body.textContent ?? '', /Unavailable/);
    assert.doesNotMatch(doc.body.textContent ?? '', /8\.5%/);
    assert.match(doc.body.textContent ?? '', /Advisory Notice/);

    // Switch to Due Diligence tab
    const tabs = Array.from(doc.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    const ddTab = tabs.find((el) => /Due Diligence/i.test(el.textContent ?? ''));
    assert.ok(ddTab, 'Due Diligence tab should render');
    await act(async () => {
      ddTab.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      ddTab.click();
    });

    // 1. Toggle without attachment -> sets status: 'self_attested'
    const toggleBtn = doc.querySelector('button[aria-label="Toggle Deeds Office Title Deed Audit"]') as HTMLButtonElement;
    assert.ok(toggleBtn, 'Checklist toggle button should render');
    await act(async () => {
      toggleBtn.click();
      await Promise.resolve();
    });

    assert.equal(updates.length, 1);
    const firstItem = updates[0].evidenceDossier?.dueDiligenceChecklist[0];
    assert.equal(firstItem?.status, 'self_attested');
    assert.equal(firstItem?.evidence, undefined);

    // 2. Open "Attach Primary-Source Document" and submit with existing attachment + metadata -> status: 'document_backed'
    const attachBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      /Attach Primary-Source Document/i.test(b.textContent ?? ''),
    );
    assert.ok(attachBtn, 'Attach Primary-Source Document button should render');
    await act(async () => {
      attachBtn.click();
    });

    const authorityInput = doc.getElementById('att-authority-dd-title') as HTMLInputElement;
    const refInput = doc.getElementById('att-ref-dd-title') as HTMLInputElement;
    const dateInput = doc.getElementById('att-date-dd-title') as HTMLInputElement;
    assert.ok(authorityInput && refInput && dateInput, 'Document metadata inputs should render');

    await act(async () => {
      setControlValue(authorityInput, 'Cape Town Deeds Office');
      setControlValue(refInput, 'T54321/2025');
      setControlValue(dateInput, '2026-11-15');
    });

    const form = authorityInput.closest('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    assert.equal(updates.length, 2);
    const promotedItem = updates[1].evidenceDossier?.dueDiligenceChecklist[0];
    assert.equal(promotedItem?.status, 'document_backed');
    assert.equal(promotedItem?.evidence?.attachmentId, 'att-deed-1');
    assert.equal(promotedItem?.evidence?.issuingAuthority, 'Cape Town Deeds Office');
    assert.equal(promotedItem?.evidence?.documentReference, 'T54321/2025');
    assert.equal(promotedItem?.evidence?.issueDate, '2026-11-15');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealMemoPDFReport renders NOI Underwriting Summary, Section 5 document references, and non-registry disclosure without Audit-Proof or 8.5% fallbacks', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const backedDeal: DealRecord = {
    id: 'deal-memo-backed',
    parcelId: 'Erf 808',
    projectName: 'Claremont Retail Corner',
    address: '22 Main Rd, Claremont',
    zoningCode: 'GB1',
    stage: 'due_diligence',
    priority: 'High',
    value: 10_000_000,
    ownerUid: 'analyst-4',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    attachments: [
      {
        id: 'att-deed-808',
        name: 'deed-808.pdf',
        url: 'https://example.com/deed-808.pdf',
        type: 'application/pdf',
        uploadedAt: '2026-12-27T00:00:00.000Z',
      },
    ],
    evidenceDossier: {
      snapshotVersion: '1.0',
      capturedAt: '2026-12-27T00:00:00.000Z',
      capturedByUid: 'analyst-4',
      parcelId: 'Erf 808',
      statutoryUnderwriting: {
        valuationZar: 10_000_000,
        valuationTier: DataConfidenceTier.VERIFIED,
        rateFactor: 0.014308,
        taxableValuationZar: 10_000_000,
        rebateDeductionZar: 0,
        monthlyRatesZar: 11_923.33,
        fixedWaterTariffZar: 310,
        fixedElectricityServiceZar: 495,
        fixedRefuseChargeZar: 225,
        totalMonthlyMunicipalCostZar: 12_953.33,
        formulaReference: 'CoCT MPRA FY2025',
        fiscalYear: 'FY2025',
      },
      underwritingIncomeSchedule: {
        grossAnnualRentZar: 1_200_000,
        incomeBasis: 'actual_lease',
        vacancyRatePercent: 5,
        annualMunicipalRatesZar: 11_923.33 * 12,
        annualLeviesZar: 60_000,
        annualInsuranceZar: 24_000,
        annualRepairsZar: 36_000,
        annualManagementFeesZar: 48_000,
      },
      spatialFindings: [],
      dueDiligenceChecklist: [
        {
          id: 'dd-1',
          title: 'Deeds Office Title Deed Audit',
          category: 'legal',
          status: 'document_backed',
          evidence: {
            attachmentId: 'att-deed-808',
            issuingAuthority: 'Cape Town Deeds Office',
            documentReference: 'T80800/2025',
            issueDate: '2026-10-12',
            attestedByUid: 'analyst-4',
          },
        },
      ],
    },
  };

  try {
    await act(async () => {
      root.render(React.createElement(DealMemoPDFReport, { deal: backedDeal }));
    });

    const text = dom.window.document.body.textContent ?? '';
    assert.doesNotMatch(text, /Audit-Proof/i);
    assert.doesNotMatch(text, /8\.5%/);
    assert.match(text, /NOI Underwriting Summary/i);
    assert.match(text, /Actual Lease/i);
    assert.match(text, /DOCUMENT-BACKED DUE DILIGENCE COMPLETE/i);
    assert.match(text, /does not perform live Cape Town Deeds Office or City of Cape Town registry queries/i);
    assert.match(text, /Cape Town Deeds Office/);
    assert.match(text, /T80800\/2025/);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
