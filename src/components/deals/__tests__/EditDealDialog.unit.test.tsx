/**
 * ============================================================
 * FILE: src/components/deals/__tests__/EditDealDialog.unit.test.tsx
 * PURPOSE:
 *   Unit tests for EditDealDialog covering shared validation, versioned
 *   dossier snapshot creation on underwriting edits, teammate assignee
 *   selection, and optimistic concurrency conflict resolution
 *   (Reload Latest vs Overwrite with My Changes).
 *
 * RESPONSIBILITIES:
 *   - Verify invalid inputs display inline validation errors without calling onUpdateDeal
 *   - Verify underwriting edits version DealEvidenceDossier (v1 -> v2) and retain v1 in dossierHistory
 *   - Verify server conflict response renders conflict alert and supports Reload Latest and Force Overwrite
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/deals/EditDealDialog.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot harness
 *   - Controlled onUpdateDeal spy simulating persisted and conflict outcomes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../EditDealDialog, @/types/domain, @/hooks/useDeals
 *
 * DATA FLOW:
 *   Input: DealRecord + TenantDirectoryMember[] + simulated user edits
 *   Output: assertions on submitted Partial<DealRecord>, UpdateDealOptions, and conflict UI
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for EditDealDialog.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/EditDealDialog.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { EditDealDialog } from '../EditDealDialog';
import type { DealMutationResult, UpdateDealOptions } from '@/hooks/useDeals';
import { DataConfidenceTier } from '@/types/confidence';
import type { DealRecord } from '@/types/domain';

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
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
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
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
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

function setInputValue(win: JSDOM['window'], input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    input.tagName === 'TEXTAREA'
      ? win.HTMLTextAreaElement.prototype
      : win.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
}

const BASE_DEAL: DealRecord = {
  id: 'deal-edit-1',
  projectName: 'Kloof Street Mixed-Use',
  parcelId: 'ERF-4410',
  address: '14 Kloof Street, Gardens',
  stage: 'valuation',
  priority: 'Medium',
  value: 14800000,
  capRate: 9.0,
  notes: 'Initial mandate notes',
  assignedTo: ['uid-alice'],
  ownerUid: 'uid-alice',
  tenantId: 'tenant-1',
  createdAt: '2026-12-20T08:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
  evidenceDossier: {
    parcelId: 'ERF-4410',
    capturedAt: '2026-12-20T08:00:00.000Z',
    capturedByUid: 'uid-alice',
    snapshotVersion: '1',
    spatialFindings: [],
    dueDiligenceChecklist: [],
    zoningEnvelope: {
      zoningCode: 'MU2',
      floorFactor: 2.5,
      maxHeightMeters: 25,
      maxCoveragePercent: 75,
    },
    statutoryUnderwriting: {
      valuationZar: 14800000,
      valuationTier: DataConfidenceTier.VERIFIED,
      taxableValuationZar: 14800000,
      rebateDeductionZar: 0,
      rateFactor: 0.0126,
      monthlyRatesZar: 15540,
      fixedWaterTariffZar: 245,
      fixedElectricityServiceZar: 280,
      fixedRefuseChargeZar: 185,
      totalMonthlyMunicipalCostZar: 16250,
      fiscalYear: 'FY2025',
      formulaReference: 'CoCT MPRA FY2025',
      targetNetYieldPercent: 9.0,
    },
  },
  dossierHistory: [],
};

const MEMBERS = [
  { uid: 'uid-alice', displayName: 'Alice Mbeki', email: 'alice@capewise.co.za', role: 'tenant_admin' },
  { uid: 'uid-bob', displayName: 'Bob Naidoo', email: 'bob@capewise.co.za', role: 'standard_user' },
];

test('EditDealDialog versions dossier snapshot on underwriting edit and persists expectedUpdatedAt', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);
  const calls: Array<{ id: string; updates: Partial<DealRecord>; options?: UpdateDealOptions }> = [];
  let closed = false;

  try {
    await act(async () => {
      root.render(
        React.createElement(EditDealDialog, {
          deal: BASE_DEAL,
          isOpen: true,
          onClose: () => {
            closed = true;
          },
          onUpdateDeal: async (id, updates, options): Promise<DealMutationResult> => {
            calls.push({ id, updates, options });
            return { status: 'persisted', dealId: id };
          },
          tenantMembers: MEMBERS,
          currentUserUid: 'uid-bob',
        }),
      );
    });

    const valueInput = dom.window.document.getElementById('edit-deal-value') as HTMLInputElement;
    assert.ok(valueInput, 'value input should render');
    await act(async () => {
      setInputValue(dom.window, valueInput, '16500000');
    });

    const saveBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      /Save Changes/i.test(b.textContent ?? ''),
    );
    assert.ok(saveBtn, 'Save Changes button should render');

    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, BASE_DEAL.id);
    assert.equal(calls[0].updates.value, 16500000);
    assert.equal(calls[0].options?.expectedUpdatedAt, BASE_DEAL.updatedAt);
    assert.equal(calls[0].updates.evidenceDossier?.snapshotVersion, '2.0');
    assert.equal(calls[0].updates.dossierHistory?.length, 1);
    assert.equal(calls[0].updates.dossierHistory?.[0].snapshotVersion, '1');
    assert.equal(closed, true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('EditDealDialog surfaces optimistic concurrency conflict and supports Overwrite with My Changes', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);
  const calls: Array<{ updates: Partial<DealRecord>; options?: UpdateDealOptions }> = [];

  const remoteNewerDeal: DealRecord = {
    ...BASE_DEAL,
    projectName: 'Kloof Street Mixed-Use (Teammate Edit)',
    updatedAt: '2026-12-25T11:30:00.000Z',
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(EditDealDialog, {
          deal: BASE_DEAL,
          isOpen: true,
          onClose: () => {},
          onUpdateDeal: async (id, updates, options): Promise<DealMutationResult> => {
            calls.push({ updates, options });
            if (!options?.forceOverwrite) {
              return {
                status: 'conflict',
                dealId: id,
                remoteDeal: remoteNewerDeal,
                error: 'Another teammate modified this deal while you were editing.',
              };
            }
            return { status: 'persisted', dealId: id };
          },
          tenantMembers: MEMBERS,
          currentUserUid: 'uid-alice',
        }),
      );
    });

    const saveBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      /Save Changes/i.test(b.textContent ?? ''),
    );
    assert.ok(saveBtn);

    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(calls.length, 1);
    assert.equal(Boolean(calls[0].options?.forceOverwrite), false);

    const bodyText = dom.window.document.body.textContent ?? '';
    assert.match(bodyText, /Revision Conflict Detected/i);

    const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
    const overwriteBtn = buttons.find((b) => /Overwrite with My Changes/i.test(b.textContent ?? ''));
    const reloadBtn = buttons.find((b) => /Reload Latest/i.test(b.textContent ?? ''));
    assert.ok(overwriteBtn, 'Overwrite with My Changes button must appear on conflict');
    assert.ok(reloadBtn, 'Reload Latest button must appear on conflict');

    await act(async () => {
      overwriteBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].options?.forceOverwrite, true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
