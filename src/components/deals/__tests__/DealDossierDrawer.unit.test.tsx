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
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { DealDossierDrawer } from '../dossier/DealDossierDrawer';
import { runDirectStageUpdate } from '../dealStageMutation';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '@/hooks/useDeals';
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

test('DealDossierDrawer shows explicit Unverified indicators when zoning and yield are absent', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(DealDossierDrawer, {
            deal: SAMPLE_DEAL,
            isOpen: true,
            onClose: () => {},
          }),
        ),
      );
    });

    const text = dom.window.document.body.textContent ?? '';
    assert.match(text, /Unverified/i, 'Drawer must display explicit Unverified indicator');
    assert.equal(text.includes('GR4'), false, 'Drawer must not fabricate GR4 zoning');
    assert.equal(text.includes('8.5%'), false, 'Drawer must not fabricate 8.5% net yield');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealDossierDrawer inline edit mode saves updated fields with recalculated CoCT rates and Delete triggers callback', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  let savedId: string | null = null;
  let savedUpdates: Partial<DealRecord> | null = null;
  let deletedDeal: DealRecord | null = null;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(DealDossierDrawer, {
            deal: SAMPLE_DEAL,
            isOpen: true,
            onClose: () => {},
            tenantMembers: [
              { uid: 'analyst-1', displayName: 'Thabo Nkosi', email: 'thabo@acme.co.za' },
              { uid: 'analyst-2', displayName: 'Naledi Mokoena', email: 'naledi@acme.co.za' },
            ],
            onUpdateDeal: async (dealId, updates) => {
              savedId = dealId;
              savedUpdates = updates;
            },
            onDeleteDeal: (deal) => {
              deletedDeal = deal;
            },
          }),
        ),
      );
    });

    const doc = dom.window.document;
    // Verify resolved owner/assignee name renders in header
    assert.equal((doc.body.textContent ?? '').includes('Thabo Nkosi'), true);

    // Click Delete button
    const deleteBtn = doc.querySelector(
      'button[aria-label="Delete Observatory Mixed-Use"]',
    ) as HTMLButtonElement | null;
    assert.ok(deleteBtn, 'Delete button should render in drawer header');
    await act(async () => {
      deleteBtn.click();
    });
    assert.equal(deletedDeal?.id, SAMPLE_DEAL.id);

    // Enter inline Edit mode
    const editBtn = doc.querySelector('button[aria-label="Edit deal"]') as HTMLButtonElement | null;
    assert.ok(editBtn, 'Edit button should render when onUpdateDeal is provided');
    await act(async () => {
      editBtn.click();
    });

    const setInputValue = (selector: string, val: string) => {
      const el = doc.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      assert.ok(el, `Expected form control ${selector}`);
      const view = el.ownerDocument.defaultView!;
      const proto =
        el.tagName === 'TEXTAREA'
          ? view.HTMLTextAreaElement.prototype
          : el.tagName === 'SELECT'
            ? view.HTMLSelectElement.prototype
            : view.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, val);
      el.dispatchEvent(new view.Event('input', { bubbles: true }));
    };

    await act(async () => {
      setInputValue('#edit-deal-project-name', 'Observatory Prime Mixed-Use');
      setInputValue('#edit-deal-value', '10500000');
      setInputValue('#edit-deal-yield', '9.25');
      setInputValue('#edit-zoning-code', 'MU2');
      setInputValue('#edit-floor-factor', '3.5');
      setInputValue('#edit-max-height', '20');
      setInputValue('#edit-max-coverage', '75');
    });

    // Toggle teammate checkbox for Naledi Mokoena
    const checkboxes = Array.from(doc.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    assert.equal(checkboxes.length, 2, 'Two teammate checkboxes should render');
    await act(async () => {
      checkboxes[1].click();
    });

    // Submit form via Save Changes button
    const saveBtn = doc.querySelector('form button[type="submit"]') as HTMLButtonElement | null;
    assert.ok(saveBtn, 'Save Changes submit button must be present');
    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(savedId, SAMPLE_DEAL.id);
    assert.ok(savedUpdates, 'onUpdateDeal must be called with payload');
    assert.equal('ownerUid' in savedUpdates, false, 'ownerUid must not be sent on update');
    assert.equal(savedUpdates.projectName, 'Observatory Prime Mixed-Use');
    assert.equal(savedUpdates.value, 10_500_000);
    assert.equal(savedUpdates.netAnnualYield, 9.25);
    assert.deepEqual(savedUpdates.assignedTo, ['analyst-2']);
    assert.equal(savedUpdates.evidenceDossier?.zoningEnvelope?.zoningCode, 'MU2');
    assert.equal(savedUpdates.evidenceDossier?.zoningEnvelope?.maxHeightMeters, 20);
    assert.equal(savedUpdates.evidenceDossier?.zoningEnvelope?.maxCoveragePercent, 75);
    assert.ok(
      typeof savedUpdates.evidenceDossier?.statutoryUnderwriting?.monthlyRatesZar === 'number' &&
        savedUpdates.evidenceDossier.statutoryUnderwriting.monthlyRatesZar > 0,
      'Recalculated CoCT FY2025 monthly rates must be included in update payload',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
