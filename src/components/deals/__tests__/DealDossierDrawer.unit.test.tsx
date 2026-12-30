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
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { runDirectStageUpdate } from '../dealStageMutation';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '@/hooks/useDeals';
import { geminiService } from '@/services/geminiService';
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

test('DealDossierDrawer drafts editable AI underwriting narrative with deterministic fallback, Gemini AI path, provenance badge, and advisory disclaimer', async () => {
  const { dom, container, cleanup } = setupDom();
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
      isUsingFixtures: true,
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

    const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
    const draftBtn = buttons.find((b) => /Draft IC Narrative/i.test(b.textContent ?? ''));
    assert.ok(draftBtn, 'Draft IC Narrative button must render in Underwriting tab');

    // 1. Fallback when AI returns null
    geminiService.generateText = async () => null;
    await act(async () => {
      draftBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement | null;
    assert.ok(textarea, 'Editable narrative textarea must render');
    assert.ok(textarea.value.includes('INVESTMENT COMMITTEE EXECUTIVE SUMMARY'), 'fallback narrative must populate textarea');
    assert.ok(textarea.value.includes('DEMO FIXTURE'), 'demo fixture notice must appear in narrative');
    assert.ok(textarea.value.includes('UNVERIFIED'), 'unverified zoning must be stated fail-closed');
    assert.ok(textarea.value.includes('ADVISORY DISCLAIMER'), 'advisory disclaimer must appear');

    const bodyText = dom.window.document.body.textContent ?? '';
    assert.ok(bodyText.includes('Deterministic Fallback'), 'provenance badge must show Deterministic Fallback');
    assert.ok(bodyText.includes('Underwriting Red Flags'), 'red flags callout must render');
    assert.ok(
      latestToasts.some((t) => /Deterministic Fallback/i.test(String(t.title ?? ''))),
      'toast must distinguish Deterministic Fallback provenance',
    );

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
    assert.ok(textarea.value.includes('ADVISORY DISCLAIMER'), 'Gemini narrative must include advisory disclaimer');
    assert.ok(
      latestToasts.some((t) => /Gemini AI/i.test(String(t.title ?? ''))),
      'toast must distinguish Gemini AI provenance',
    );
  } finally {
    geminiService.generateText = origGenerateText;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
