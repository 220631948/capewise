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
 *   - 2026-12-30: Added unit tests for executive summary hydration on open/switch,
 *     persistence via onUpdateDeal after AI drafting and manual edits (including
 *     clearing and legacy deals without evidenceDossier), flush on close and map
 *     navigation, and error/read-only retention.
 *   - 2026-12-29: Added unit test for Draft Executive Summary button, editable
 *     summary rendering, and Gemini AI / Deterministic Fallback toast feedback.
 *   - 2026-12-25: Created unit tests for DealDossierDrawer stage mutation guards and single-owner toasts.
 *   - 2026-12-29: Dynamically import DealDossierDrawer after setupDom() installs JSDOM globals so @radix-ui/utils canUseDOM evaluates true and SheetPortal mounts.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/DealDossierDrawer.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useRef, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { runDirectStageUpdate } from '../dealStageMutation';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '@/hooks/useDeals';
import { geminiService } from '@/services/geminiService';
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
    'HTMLTextAreaElement',
    'FocusEvent',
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
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.FocusEvent = dom.window.FocusEvent;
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
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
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
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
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

test('DealDossierDrawer Draft Executive Summary populates editable textarea with fallback and Gemini AI toasts', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
  const root = createRoot(container);

  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;
  const origGenerateText = geminiService.generateText;

  function Harness() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts;
    dismissAll = () => dismiss();
    return React.createElement(DealDossierDrawer, {
      deal: SAMPLE_DEAL,
      isOpen: true,
      onClose: () => {},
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

    const draftBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Draft Executive Summary/i.test(b.textContent ?? ''));
    assert.ok(draftBtn, 'Draft Executive Summary button must render in Underwriting tab');

    const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement | null;
    assert.ok(textarea, 'Editable executive summary textarea must render');

    // 1. Fallback when AI returns null
    geminiService.generateText = async () => null;
    await act(async () => {
      draftBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.match(textarea.value, /EXECUTIVE SUMMARY: Observatory Mixed-Use/);
    assert.match(textarea.value, /STATUTORY ADVISORY/i);
    assert.equal(latestToasts[0]?.title, 'Executive Summary Drafted (Deterministic Fallback)');

    // 2. Gemini AI success path
    await act(async () => {
      dismissAll();
    });
    geminiService.generateText = async () =>
      'Observatory Mixed-Use is an R 8.2M acquisition opportunity with unverified zoning rights pending certified DMS 2015 confirmation.';
    await act(async () => {
      draftBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.match(textarea.value, /Observatory Mixed-Use is an R 8\.2M acquisition opportunity/);
    assert.match(textarea.value, /STATUTORY ADVISORY/i);
    assert.equal(latestToasts[0]?.title, 'Executive Summary Drafted (Gemini AI)');
  } finally {
    geminiService.generateText = origGenerateText;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

function setTextareaValue(dom: JSDOM, textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLTextAreaElement.prototype,
    'value',
  )?.set;
  assert.ok(setter, 'HTMLTextAreaElement value setter must exist');
  setter.call(textarea, value);
  textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  textarea.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function blurElement(dom: JSDOM, el: HTMLElement) {
  el.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
}

function makeDossierDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    ...SAMPLE_DEAL,
    id: 'deal-dossier-1',
    projectName: 'Claremont Mixed-Use',
    parcelId: 'Erf 101',
    evidenceDossier: {
      snapshotVersion: '1.0',
      capturedAt: '2026-12-20T00:00:00.000Z',
      capturedByUid: 'analyst-1',
      parcelId: 'Erf 101',
      statutoryUnderwriting: {
        fiscalYear: 'FY2025/26',
        valuationZar: 8200000,
        valuationTier: DataConfidenceTier.VERIFIED,
        taxableValuationZar: 8200000,
        rebateDeductionZar: 0,
        rateFactor: 0.006344,
        monthlyRatesZar: 4335,
        fixedWaterTariffZar: 500,
        fixedElectricityServiceZar: 1200,
        fixedRefuseChargeZar: 350,
        totalMonthlyMunicipalCostZar: 6385,
        formulaReference: 'CoCT FY2025/26 MPRA',
      },
      spatialFindings: [],
      dueDiligenceChecklist: [],
      executiveSummary: 'Persisted dossier executive summary for Claremont.',
    },
    ...overrides,
  };
}

test('DealDossierDrawer hydrates persisted executiveSummary on open and deal switch', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
  const root = createRoot(container);

  const dossierDeal = makeDossierDeal();
  const legacyDeal: DealRecord = {
    ...SAMPLE_DEAL,
    id: 'deal-legacy-2',
    projectName: 'Legacy Deal Without Dossier',
    executiveSummary: 'Legacy top-level executive summary.',
  };
  const emptyDeal: DealRecord = {
    ...SAMPLE_DEAL,
    id: 'deal-empty-3',
    projectName: 'Fresh Deal',
  };

  let setCurrentDeal!: (next: DealRecord | null) => void;

  function Harness() {
    const [currentDeal, setDeal] = useState<DealRecord | null>(dossierDeal);
    setCurrentDeal = setDeal;
    return React.createElement(DealDossierDrawer, {
      deal: currentDeal,
      isOpen: Boolean(currentDeal),
      onClose: () => setDeal(null),
      onUpdateDeal: async () => {},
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

    const getTextarea = () =>
      dom.window.document.querySelector('textarea') as HTMLTextAreaElement | null;

    assert.equal(getTextarea()?.value, 'Persisted dossier executive summary for Claremont.');
    assert.match(dom.window.document.body.textContent ?? '', /Saved/);

    // Switch to legacy deal without evidenceDossier
    await act(async () => {
      setCurrentDeal(legacyDeal);
    });
    assert.equal(getTextarea()?.value, 'Legacy top-level executive summary.');

    // Switch to deal with no persisted summary
    await act(async () => {
      setCurrentDeal(emptyDeal);
    });
    assert.equal(getTextarea()?.value, '');

    // Switch back to dossier deal — summary is restored
    await act(async () => {
      setCurrentDeal(dossierDeal);
    });
    assert.equal(getTextarea()?.value, 'Persisted dossier executive summary for Claremont.');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer persists AI-drafted and manually edited summaries (including clearing and legacy deals)', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
  const root = createRoot(container);

  const origGenerateText = geminiService.generateText;
  const updateCalls: Array<{ id: string; updates: Partial<DealRecord> }> = [];
  let setCurrentDeal!: (next: DealRecord) => void;

  const baseDossier = makeDossierDeal();
  const { executiveSummary: _omitted, ...dossierWithoutSummary } = baseDossier.evidenceDossier!;
  void _omitted;
  const initialDossierDeal = makeDossierDeal({
    evidenceDossier: dossierWithoutSummary,
  });

  function Harness() {
    const [currentDeal, setDeal] = useState<DealRecord>(initialDossierDeal);
    setCurrentDeal = setDeal;
    return React.createElement(DealDossierDrawer, {
      deal: currentDeal,
      isOpen: true,
      onClose: () => {},
      onUpdateDeal: async (id, updates) => {
        updateCalls.push({ id, updates });
        setDeal((prev) => ({ ...prev, ...updates }));
      },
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

    const draftBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Draft Executive Summary/i.test(b.textContent ?? ''));
    const saveBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Save Summary/i.test(b.textContent ?? ''));
    const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement;
    assert.ok(draftBtn && saveBtn && textarea);

    // 1. AI draft auto-saves into evidenceDossier.executiveSummary
    geminiService.generateText = async () =>
      'AI-drafted summary for Claremont Mixed-Use covering CoCT FY2025/26 statutory rates and pending DMS 2015 zoning verification.';
    await act(async () => {
      draftBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].id, initialDossierDeal.id);
    assert.match(
      updateCalls[0].updates.evidenceDossier?.executiveSummary ?? '',
      /AI-drafted summary for Claremont/,
    );
    assert.match(dom.window.document.body.textContent ?? '', /Saved/);

    // 2. Manual edit marks Unsaved changes and saves on blur
    await act(async () => {
      setTextareaValue(dom, textarea, 'Analyst edited summary.');
    });
    assert.match(dom.window.document.body.textContent ?? '', /Unsaved changes/);
    assert.equal(saveBtn.disabled, false);

    await act(async () => {
      blurElement(dom, textarea);
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(updateCalls.length, 2);
    assert.equal(
      updateCalls[1].updates.evidenceDossier?.executiveSummary,
      'Analyst edited summary.',
    );
    assert.match(dom.window.document.body.textContent ?? '', /Saved/);

    // 3. Clearing the textarea and clicking Save Summary persists empty string
    await act(async () => {
      setTextareaValue(dom, textarea, '');
    });
    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(updateCalls.length, 3);
    assert.equal(updateCalls[2].updates.evidenceDossier?.executiveSummary, '');

    // 4. Legacy deal without evidenceDossier persists to top-level executiveSummary without fabricating dossier
    await act(async () => {
      setCurrentDeal(SAMPLE_DEAL);
    });
    const legacyTextarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement;
    const legacySaveBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Save Summary/i.test(b.textContent ?? ''))!;

    await act(async () => {
      setTextareaValue(dom, legacyTextarea, 'Legacy deal summary text.');
    });
    await act(async () => {
      legacySaveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(updateCalls.length, 4);
    assert.equal(updateCalls[3].id, SAMPLE_DEAL.id);
    assert.equal(updateCalls[3].updates.executiveSummary, 'Legacy deal summary text.');
    assert.equal(updateCalls[3].updates.evidenceDossier, undefined);
  } finally {
    geminiService.generateText = origGenerateText;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer flushes pending executiveSummary edits before onClose and map navigation', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
  const root = createRoot(container);

  const events: string[] = [];
  const deal = makeDossierDeal();

  function Harness() {
    return React.createElement(DealDossierDrawer, {
      deal,
      isOpen: true,
      onClose: () => {
        events.push('close');
      },
      onLocate: () => {
        events.push('locate');
      },
      onUpdateDeal: async (_id, updates) => {
        events.push(`save:${updates.evidenceDossier?.executiveSummary ?? updates.executiveSummary}`);
      },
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

    const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement;
    const mapBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Map/i.test(b.textContent ?? '') && b.title === 'Inspect on Interactive Map');
    const closeBtn = dom.window.document.querySelector(
      'button[aria-label="Close dossier drawer"]',
    ) as HTMLButtonElement | null;
    assert.ok(textarea && mapBtn && closeBtn);

    // Edit and click Map without blurring first
    await act(async () => {
      setTextareaValue(dom, textarea, 'Flushed before map');
    });
    await act(async () => {
      mapBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.deepEqual(events, ['save:Flushed before map', 'locate']);

    // Edit again and click Close without blurring first
    await act(async () => {
      setTextareaValue(dom, textarea, 'Flushed before close');
    });
    await act(async () => {
      closeBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.deepEqual(events, [
      'save:Flushed before map',
      'locate',
      'save:Flushed before close',
      'close',
    ]);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer retains edits and shows destructive error toast when onUpdateDeal rejects', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { DealDossierDrawer } = await import('../dossier/DealDossierDrawer');
  const root = createRoot(container);

  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;

  function Harness() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts;
    dismissAll = () => dismiss();
    return React.createElement(DealDossierDrawer, {
      deal: makeDossierDeal(),
      isOpen: true,
      onClose: () => {},
      onUpdateDeal: async () => {
        throw new Error('Network unavailable while saving');
      },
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

    const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement;
    const saveBtn = Array.from<HTMLButtonElement>(
      dom.window.document.querySelectorAll('button'),
    ).find((b) => /Save Summary/i.test(b.textContent ?? ''))!;

    await act(async () => {
      setTextareaValue(dom, textarea, 'Unsaved analyst notes during outage');
    });
    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(textarea.value, 'Unsaved analyst notes during outage');
    assert.match(dom.window.document.body.textContent ?? '', /Save failed/);
    assert.equal(saveBtn.disabled, false, 'Save Summary must remain enabled for retry after error');
    assert.equal(latestToasts[0]?.title, 'Save Failed');
    assert.equal(latestToasts[0]?.variant, 'destructive');
    assert.match(String(latestToasts[0]?.description ?? ''), /Network unavailable while saving/);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
