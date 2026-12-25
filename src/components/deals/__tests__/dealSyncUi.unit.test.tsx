/**
 * ============================================================
 * FILE: src/components/deals/__tests__/dealSyncUi.unit.test.tsx
 * PURPOSE:
 *   Unit and static contract tests verifying DealDossierDrawer single-toast
 *   and busy-disabled footer stage controls, plus MapPage/DealsPage removal
 *   of the dead capewise:create-deal event fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify DealDossierDrawer disables both footer stage buttons while
 *     onStageChange is in flight and blocks rapid re-entrant clicks
 *   - Verify DealDossierDrawer emits zero unconditional toasts on stage updates
 *   - Verify MapPage no longer dispatches capewise:create-deal and handles
 *     'persisted', 'staged_locally', and 'failed' outcomes
 *   - Verify DealsPage no longer listens for capewise:create-deal and renders
 *     the unsynced-deals banner and Retry Sync controls
 *
 * ARCHITECTURE ROLE:
 *   UI regression suite for deal staging, retry controls, and drawer stage guards.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 harness for DealDossierDrawer + MemoryRouter + useToast
 *   - Source-level contract assertions for MapPage, DealsPage, and AddDealDialog
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, react-router, jsdom, node:test, node:assert/strict
 *   - @/components/deals/dossier/DealDossierDrawer, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: synthetic DealRecord and deferred onStageChange mock
 *   Output: assertions on button disabled state, call counts, and toast queue
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit tests for DealDossierDrawer and deal sync UI contracts.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/dealSyncUi.unit.test.tsx`.
 * ============================================================
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DealDossierDrawer } from '../dossier/DealDossierDrawer';
import { AddDealDialog } from '../AddDealDialog';
import { useToast } from '@/components/ui/useToast';
import type { DealMutationResult } from '@/hooks/useDeals';
import type { DealRecord, DealStage } from '@/types/domain';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });
  const win = dom.window;

  const globals = [
    'window',
    'document',
    'HTMLElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'EventTarget',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const previous = new Map<string, unknown>();
  for (const key of globals) {
    previous.set(key, (globalThis as Record<string, unknown>)[key]);
    if (key in win) {
      (globalThis as Record<string, unknown>)[key] = (win as unknown as Record<string, unknown>)[
        key
      ];
    }
  }
  if (!globalThis.requestAnimationFrame) {
    (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = (
      cb: FrameRequestCallback
    ) => setTimeout(() => cb(Date.now()), 0);
  }
  if (!globalThis.cancelAnimationFrame) {
    (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
      clearTimeout(id);
  }
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: win.document.getElementById('root')!,
    cleanup: () => {
      for (const key of globals) {
        (globalThis as Record<string, unknown>)[key] = previous.get(key);
      }
      win.close();
    },
  };
}

const SAMPLE_DEAL: DealRecord = {
  id: 'deal-dossier-1',
  parcelId: 'wcgp-1029',
  projectName: '5 Retreat Road Acquisition',
  address: '5 Retreat Road, Retreat',
  stage: 'qualified',
  priority: 'High',
  value: 1450000,
  ownerUid: 'user-a',
  tenantId: 'tenant-1',
  createdAt: '2026-12-25T08:00:00.000Z',
  updatedAt: '2026-12-25T08:00:00.000Z',
};

test('DealDossierDrawer disables both footer stage buttons while updating and emits no unconditional toasts', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let resolveStageChange!: () => void;
  const stageCalls: Array<{ id: string; stage: DealStage }> = [];
  let observedToasts: Array<{ title?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;

  function Harness() {
    const { toasts, dismiss } = useToast();
    observedToasts = toasts as Array<{ title?: React.ReactNode; variant?: string }>;
    dismissAll = () => dismiss();
    return React.createElement(
      MemoryRouter,
      null,
      React.createElement(DealDossierDrawer, {
        deal: SAMPLE_DEAL,
        isOpen: true,
        onClose: () => {},
        onStageChange: async (id: string, nextStage: DealStage) => {
          stageCalls.push({ id, stage: nextStage });
          await new Promise<void>((resolve) => {
            resolveStageChange = resolve;
          });
        },
      })
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {
      dismissAll();
    });

    const buttons = Array.from(document.querySelectorAll('button'));
    const prevBtn = buttons.find((b) => b.textContent?.includes('Previous Stage')) as
      HTMLButtonElement | undefined;
    const advanceBtn = buttons.find((b) => b.textContent?.includes('Advance to')) as
      HTMLButtonElement | undefined;

    assert.ok(prevBtn, 'Previous Stage button should render');
    assert.ok(advanceBtn, 'Advance stage button should render');
    assert.equal(prevBtn.disabled, false);
    assert.equal(advanceBtn.disabled, false);

    // Click Advance and verify both footer stage buttons disable while in flight
    await act(async () => {
      advanceBtn.click();
    });

    const buttonsWhileBusy = Array.from(document.querySelectorAll('button'));
    const updatingBtns = buttonsWhileBusy.filter((b) =>
      b.textContent?.includes('Updating…')
    ) as HTMLButtonElement[];
    assert.equal(
      updatingBtns.length,
      2,
      'both Previous Stage and Advance buttons must show busy state'
    );
    assert.ok(
      updatingBtns.every((b) => b.disabled),
      'both footer stage buttons must be disabled while updating'
    );
    assert.equal(stageCalls.length, 1);

    // Rapid second click while busy must not fire another mutation
    await act(async () => {
      updatingBtns[0].click();
      updatingBtns[1].click();
    });
    assert.equal(stageCalls.length, 1, 're-entrant stage clicks must be blocked');

    // Resolve stage mutation and verify DealDossierDrawer emitted NO unconditional toast
    await act(async () => {
      resolveStageChange();
    });

    assert.equal(
      observedToasts.length,
      0,
      'DealDossierDrawer must not emit unconditional Deal Advanced / Deal Regressed toasts'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('MapPage, DealsPage, and AddDealDialog contracts enforce real staging without capewise:create-deal fallback', () => {
  const mapPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8'
  );
  const dealsPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/DealsPage.tsx'),
    'utf8'
  );
  const addDialogSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/deals/AddDealDialog.tsx'),
    'utf8'
  );

  assert.equal(
    mapPageSrc.includes('capewise:create-deal'),
    false,
    'MapPage must not dispatch capewise:create-deal'
  );
  assert.ok(mapPageSrc.includes("title: 'Persisted'"), 'MapPage must report Persisted');
  assert.ok(
    mapPageSrc.includes("title: 'Saved Locally (Pending Sync)'"),
    'MapPage must report Saved Locally (Pending Sync)'
  );
  assert.ok(mapPageSrc.includes("title: 'Save Failed'"), 'MapPage must report Save Failed');

  assert.equal(
    dealsPageSrc.includes('capewise:create-deal'),
    false,
    'DealsPage must not listen for capewise:create-deal'
  );
  assert.ok(dealsPageSrc.includes('Retry Sync'), 'DealsPage must render Retry Sync controls');
  assert.ok(dealsPageSrc.includes('Unsynced'), 'DealsPage must render Unsynced badges');

  assert.ok(
    addDialogSrc.includes('role="alert"'),
    'AddDealDialog must render an inline error alert on failed saves'
  );
  assert.equal(
    addDialogSrc.includes('Deal staged locally for'),
    false,
    'AddDealDialog must not emit the legacy fake local staging toast'
  );
});

test('AddDealDialog keeps dialog open with preserved fields and inline alert on failed save, and closes with warning toast on staged_locally', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let closedCount = 0;
  let observedToasts: Array<{
    title?: React.ReactNode;
    description?: React.ReactNode;
    variant?: string;
  }> = [];
  let dismissAll!: () => void;
  let nextResult: DealMutationResult = {
    status: 'failed',
    dealId: null,
    error: 'Missing or insufficient permissions.',
  };

  function Harness() {
    const { toasts, dismiss } = useToast();
    observedToasts = toasts as Array<{
      title?: React.ReactNode;
      description?: React.ReactNode;
      variant?: string;
    }>;
    dismissAll = () => dismiss();
    return React.createElement(
      MemoryRouter,
      null,
      React.createElement(AddDealDialog, {
        isOpen: true,
        onClose: () => {
          closedCount += 1;
        },
        initialData: {
          projectName: 'Kloof Street Site',
          parcelId: 'Erf 4410',
          address: '14 Kloof Street',
          value: 14800000,
        },
        createDealOverride: async () => nextResult,
      })
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {
      dismissAll();
    });

    const form = document.querySelector('form') as HTMLFormElement | null;
    assert.ok(form, 'AddDealDialog form should render');

    // 1. Failed save: dialog must stay open, inputs preserved, inline role="alert" shown, no success/staged toast
    await act(async () => {
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    });

    assert.equal(closedCount, 0, 'AddDealDialog must stay open on failed save');
    const alertEl = document.querySelector('[role="alert"]');
    assert.ok(alertEl, 'inline alert must be visible on failed save');
    assert.match(alertEl.textContent || '', /Missing or insufficient permissions/i);

    const projectNameInput = document.getElementById(
      'modal-deal-projectName'
    ) as HTMLInputElement | null;
    assert.equal(
      projectNameInput?.value,
      'Kloof Street Site',
      'user inputs must remain intact after failure'
    );
    assert.equal(
      observedToasts.length,
      0,
      'failed save must not emit fake success or staged toast'
    );

    // 2. Transient outage -> staged_locally: closes dialog and emits warning toast
    nextResult = {
      status: 'staged_locally',
      dealId: 'local-deal-99',
      error: 'client is offline',
    };
    await act(async () => {
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    });

    assert.equal(closedCount, 1, 'AddDealDialog must close after staged_locally');
    const warningToast = observedToasts.find((t) => t.variant === 'warning');
    assert.ok(warningToast, 'staged_locally must emit a warning toast');
    assert.match(String(warningToast.title), /Saved Locally/i);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
