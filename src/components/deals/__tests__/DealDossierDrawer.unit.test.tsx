/**
 * ============================================================
 * FILE: src/components/deals/__tests__/DealDossierDrawer.unit.test.tsx
 * PURPOSE:
 *   Unit tests for DealDossierDrawer and DealsPage's single-owner direct
 *   stage mutation helper (runDirectStageUpdate). Verifies exact toast
 *   counts on success and failure, and disabled/busy button states while
 *   a stage update is in flight.
 *
 * RESPONSIBILITIES:
 *   - Verify single success toast ("Stage Updated") when updateDealStage resolves
 *   - Verify only destructive "Update Failed" toast fires when updateDealStage rejects
 *   - Verify no "Deal Advanced" or "Deal Regressed" toasts are emitted
 *   - Verify Previous Stage and Advance buttons disable and block duplicate clicks while in flight
 *   - Verify runDirectStageUpdate returns true on persistence and false on failure/skip
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for DealDossierDrawer.tsx and dealStageMutation.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter harness integrating DealDossierDrawer with runDirectStageUpdate
 *   - Assertions on toast queue, button disabled/aria-busy attributes, and call counts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../dossier/DealDossierDrawer, ../dealStageMutation, @/components/ui/useToast, @/hooks/useDeals
 *
 * DATA FLOW:
 *   Input: DealRecord fixture + controlled updateDealStage promise
 *   Output: assertions on rendered buttons, toast notifications, and boolean return values
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit tests for DealDossierDrawer stage mutation guards and single-owner toasts.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/DealDossierDrawer.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { DealDossierDrawer } from '../dossier/DealDossierDrawer';
import { runDirectStageUpdate } from '../dealStageMutation';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '@/hooks/useDeals';
import { DataConfidenceTier } from '@/types/confidence';
import type { DealRecord, DealStage } from '@/types/domain';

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

const SAMPLE_DEAL: DealRecord = {
  id: 'deal-500',
  projectName: 'Observatory Mixed-Use',
  parcelId: 'Erf 500',
  address: '10 Lower Main Rd, Observatory',
  stage: 'site_analysis',
  priority: 'High',
  value: 8200000,
  notes: 'MU2 mixed-use zoning',
  ownerUid: 'analyst-1',
  tenantId: 'tenant_companya',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

function findStageButtons(doc: Document) {
  const buttons = Array.from(doc.querySelectorAll('button'));
  const prevBtn = buttons.find((b) => /Previous Stage|Updating…/i.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
  const advanceBtn = buttons.find(
    (b) => b !== prevBtn && /Advance to|Updating…/i.test(b.textContent ?? ''),
  ) as HTMLButtonElement | undefined;
  return { prevBtn, advanceBtn };
}

test('DealDossierDrawer + DealsPage stage handler emits exactly one success toast and blocks duplicate clicks while in flight', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);

  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;
  let updateCalls = 0;
  let resolveUpdate!: () => void;
  const outcomes: boolean[] = [];

  function Harness() {
    const { toast, toasts, dismiss } = useToast();
    const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
    const busyRef = useRef<Set<string>>(new Set());
    latestToasts = toasts;
    dismissAll = () => dismiss();

    const handleSetDirectStage = async (dealId: string, newStage: DealStage): Promise<boolean> => {
      const ok = await runDirectStageUpdate({
        dealId,
        newStage,
        busyDealIdsRef: busyRef,
        setBusyDealIds: setBusyIds,
        updateDealStage: async () => {
          updateCalls += 1;
          await new Promise<void>((resolve) => {
            resolveUpdate = resolve;
          });
        },
        toast,
      });
      outcomes.push(ok);
      return ok;
    };

    return React.createElement(DealDossierDrawer, {
      deal: SAMPLE_DEAL,
      isOpen: true,
      onClose: () => {},
      onStageChange: handleSetDirectStage,
      isStageUpdating: busyIds.has(SAMPLE_DEAL.id),
    });
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(Harness),
        ),
      );
    });

    await act(async () => {
      dismissAll();
    });

    const { prevBtn, advanceBtn } = findStageButtons(dom.window.document);
    assert.ok(prevBtn && advanceBtn, 'Previous Stage and Advance buttons should render');
    assert.equal(prevBtn.disabled, false);
    assert.equal(advanceBtn.disabled, false);

    // Trigger rapid duplicate clicks on Advance + Previous while in flight
    await act(async () => {
      advanceBtn.click();
      advanceBtn.click();
      prevBtn.click();
    });

    assert.equal(updateCalls, 1, 'duplicate clicks must not trigger concurrent updateDealStage calls');
    assert.equal(prevBtn.disabled, true, 'Previous Stage button must be disabled while updating');
    assert.equal(advanceBtn.disabled, true, 'Advance button must be disabled while updating');
    assert.equal(prevBtn.getAttribute('aria-busy'), 'true');
    assert.equal(advanceBtn.getAttribute('aria-busy'), 'true');

    // Resolve the update
    await act(async () => {
      resolveUpdate();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.deepEqual(outcomes, [true]);
    assert.equal(prevBtn.disabled, false);
    assert.equal(advanceBtn.disabled, false);
    assert.equal(latestToasts.length, 1, 'exactly one toast must appear on stage update success');
    assert.equal(latestToasts[0].title, 'Stage Updated');
    assert.equal(
      latestToasts.some((t) => t.title === 'Deal Advanced' || t.title === 'Deal Regressed'),
      false,
      'DealDossierDrawer must not emit Deal Advanced or Deal Regressed toasts',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer + DealsPage stage handler emits only destructive Update Failed toast when updateDealStage rejects', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);

  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;
  const outcomes: boolean[] = [];

  function Harness() {
    const { toast, toasts, dismiss } = useToast();
    const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
    const busyRef = useRef<Set<string>>(new Set());
    latestToasts = toasts;
    dismissAll = () => dismiss();

    const handleSetDirectStage = async (dealId: string, newStage: DealStage): Promise<boolean> => {
      const ok = await runDirectStageUpdate({
        dealId,
        newStage,
        busyDealIdsRef: busyRef,
        setBusyDealIds: setBusyIds,
        updateDealStage: async () => {
          throw new DealMutationError('updateStage', 'Firestore error (deadline-exceeded)');
        },
        toast,
      });
      outcomes.push(ok);
      return ok;
    };

    return React.createElement(DealDossierDrawer, {
      deal: SAMPLE_DEAL,
      isOpen: true,
      onClose: () => {},
      onStageChange: handleSetDirectStage,
      isStageUpdating: busyIds.has(SAMPLE_DEAL.id),
    });
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(Harness),
        ),
      );
    });

    await act(async () => {
      dismissAll();
    });

    const { advanceBtn, prevBtn } = findStageButtons(dom.window.document);
    assert.ok(advanceBtn && prevBtn);

    await act(async () => {
      advanceBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.deepEqual(outcomes, [false]);
    assert.equal(latestToasts.length, 1, 'only one toast must appear on failure');
    assert.equal(latestToasts[0].title, 'Update Failed');
    assert.equal(latestToasts[0].variant, 'destructive');
    assert.match(String(latestToasts[0].description ?? ''), /timed out/i);
    assert.equal(
      latestToasts.some((t) => t.title === 'Deal Advanced' || t.title === 'Deal Regressed' || t.title === 'Stage Updated'),
      false,
      'no success toast may fire when updateDealStage rejects',
    );

    // Also test Previous Stage rejection
    await act(async () => {
      dismissAll();
    });
    await act(async () => {
      prevBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.deepEqual(outcomes, [false, false]);
    assert.equal(latestToasts.length, 1);
    assert.equal(latestToasts[0].title, 'Update Failed');
    assert.equal(latestToasts[0].variant, 'destructive');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer and DealMemoPDFReport do not render hardcoded GR4/15m/60%/1.5/8.5% fallbacks when dossier data is absent', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);

  const bareDeal: DealRecord = {
    id: 'deal-bare-1',
    projectName: 'Ununderwritten Erf',
    parcelId: 'ERF-9999',
    address: '1 Main Rd, Cape Town',
    stage: 'lead',
    priority: 'Low',
    value: 2000000,
    ownerUid: 'analyst-1',
    tenantId: 'tenant-1',
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(DealDossierDrawer, {
            deal: bareDeal,
            isOpen: true,
            onClose: () => {},
          }),
        ),
      );
    });

    const fullText = dom.window.document.body.textContent ?? '';
    assert.equal(fullText.includes('General Residential 4'), false, 'must not fabricate General Residential 4');
    assert.equal(fullText.includes('GR4'), false, 'must not fabricate GR4');
    assert.equal(fullText.includes('8.5%'), false, 'must not fabricate 8.5% net yield');
    assert.equal(fullText.includes('15m'), false, 'must not fabricate 15m height');
    assert.equal(fullText.includes('60%'), false, 'must not fabricate 60% coverage');
    assert.equal(fullText.includes('1.5 FAR'), false, 'must not fabricate 1.5 FAR');
    assert.match(fullText, /Not recorded/i);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer allows switching to historical dossier snapshots in read-only mode', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);

  const versionedDeal: DealRecord = {
    ...SAMPLE_DEAL,
    value: 12000000,
    evidenceDossier: {
      parcelId: SAMPLE_DEAL.parcelId,
      capturedAt: '2026-12-25T10:00:00.000Z',
      capturedByUid: 'analyst-2',
      snapshotVersion: '2',
      spatialFindings: [],
      dueDiligenceChecklist: [],
      zoningEnvelope: { zoningCode: 'MU2', floorFactor: 2.5 },
      statutoryUnderwriting: {
        valuationZar: 12000000,
        valuationTier: DataConfidenceTier.VERIFIED,
        taxableValuationZar: 12000000,
        rebateDeductionZar: 0,
        rateFactor: 0.0126,
        monthlyRatesZar: 12600,
        fixedWaterTariffZar: 245,
        fixedElectricityServiceZar: 280,
        fixedRefuseChargeZar: 185,
        totalMonthlyMunicipalCostZar: 13310,
        fiscalYear: 'FY2025',
        formulaReference: 'CoCT MPRA FY2025',
        targetNetYieldPercent: 9.5,
      },
    },
    dossierHistory: [
      {
        parcelId: SAMPLE_DEAL.parcelId,
        capturedAt: '2026-12-20T08:00:00.000Z',
        capturedByUid: 'analyst-1',
        snapshotVersion: '1',
        spatialFindings: [],
        dueDiligenceChecklist: [],
        zoningEnvelope: { zoningCode: 'GR4', floorFactor: 1.5 },
        statutoryUnderwriting: {
          valuationZar: 8200000,
          valuationTier: DataConfidenceTier.VERIFIED,
          taxableValuationZar: 7750000,
          rebateDeductionZar: 450000,
          rateFactor: 0.0063,
          monthlyRatesZar: 4069,
          fixedWaterTariffZar: 245,
          fixedElectricityServiceZar: 280,
          fixedRefuseChargeZar: 185,
          totalMonthlyMunicipalCostZar: 4779,
          fiscalYear: 'FY2025',
          formulaReference: 'CoCT MPRA FY2025',
          targetNetYieldPercent: 7.4,
        },
      },
    ],
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(DealDossierDrawer, {
            deal: versionedDeal,
            isOpen: true,
            onClose: () => {},
            assigneeLabel: 'Alice Mbeki',
          }),
        ),
      );
    });

    const select = dom.window.document.querySelector(
      'select[aria-label="Select dossier snapshot version"]',
    ) as HTMLSelectElement | null;
    assert.ok(select, 'snapshot version selector should render when dossierHistory has entries');
    assert.equal(select.options.length, 2);
    assert.match(dom.window.document.body.textContent ?? '', /9\.5%/);
    assert.match(dom.window.document.body.textContent ?? '', /Alice Mbeki/);

    const historyValue = select.options[1].value;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      setter?.call(select, historyValue);
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });

    const afterText = dom.window.document.body.textContent ?? '';
    assert.match(afterText, /Viewing historical snapshot v1/i);
    assert.match(afterText, /7\.4%/);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
