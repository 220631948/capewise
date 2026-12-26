/**
 * ============================================================
 * FILE: src/components/deals/__tests__/sharedTenantPipeline.unit.test.tsx
 * PURPOSE:
 *   Unit tests for shared tenant pipeline helpers, teammate assignment
 *   mapping, inline deal underwriting recalculation, KanbanCard deletion,
 *   and DealMemoPDFReport unverified-field truthfulness.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveOrganizationTenantId distinguishes org tenants from solo users
 *   - Verify sanitizeDealUpdates strips immutable fields (ownerUid, tenantId, id, createdAt)
 *   - Verify normalizeTenantMembers / formatDealAssignees map UIDs to names/emails
 *   - Verify buildDealUpdatePayload recalculates CoCT FY2025 statutory rates on value/zoning change
 *   - Verify DealMemoPDFReport shows Unverified instead of silent GR4/15m/60%/8.5% fallbacks
 *   - Verify KanbanCard displays resolved assignee label and triggers onDelete
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared tenant pipeline & inline deal editing.
 *
 * KEY ELEMENTS:
 *   - Pure helper unit tests + JSDOM React render tests for KanbanCard and DealMemoPDFReport
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useDeals, ../dealTeamUtils, ../dealEditUtils, ../kanban/KanbanCard, ../dossier/DealMemoPDFReport
 *
 * DATA FLOW:
 *   Input: DealRecord & tenant user fixtures
 *   Output: assertions on payloads, resolved labels, and rendered DOM text
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created comprehensive unit tests for shared tenant pipeline and inline editing.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/sharedTenantPipeline.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { resolveOrganizationTenantId, sanitizeDealUpdates } from '@/hooks/useDeals';
import {
  buildMemberMap,
  formatDealAssignees,
  normalizeTenantMembers,
  resolveMemberLabel,
} from '../dealTeamUtils';
import { buildDealUpdatePayload, computeStatutorySnapshot, createInitialEditValues } from '../dealEditUtils';
import { KanbanCard } from '../kanban/KanbanCard';
import { DealMemoPDFReport } from '../dossier/DealMemoPDFReport';
import { coctFY2025 } from '@/services/SpatialComputationService';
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

const BASE_DEAL: DealRecord = {
  id: 'deal-tenant-1',
  projectName: 'Claremont Infill',
  parcelId: 'Erf 8812',
  address: '42 Main Rd, Claremont',
  stage: 'due_diligence',
  priority: 'Medium',
  value: 5_000_000,
  notes: 'Initial screening',
  ownerUid: 'uid-owner-1',
  tenantId: 'tenant-acme',
  assignedTo: ['uid-analyst-2'],
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

test('resolveOrganizationTenantId returns org tenantId and null for solo users', () => {
  assert.equal(
    resolveOrganizationTenantId({ userUid: 'uid-1', claimsTenantId: 'tenant-acme' }),
    'tenant-acme',
  );
  assert.equal(
    resolveOrganizationTenantId({ userUid: 'uid-1', userTenantId: 'tenant-acme' }),
    'tenant-acme',
  );
  assert.equal(
    resolveOrganizationTenantId({ userUid: 'uid-1', projectTenantId: 'tenant-acme' }),
    'tenant-acme',
  );
  // Solo user without tenant
  assert.equal(resolveOrganizationTenantId({ userUid: 'uid-1' }), null);
  // Solo user where tenantId equals uid
  assert.equal(
    resolveOrganizationTenantId({
      userUid: 'uid-1',
      claimsTenantId: 'uid-1',
      userTenantId: 'uid-1',
      projectTenantId: 'uid-1',
    }),
    null,
  );
  // Signed-out guest
  assert.equal(
    resolveOrganizationTenantId({ userUid: null, claimsTenantId: 'tenant-acme' }),
    null,
  );
});

test('sanitizeDealUpdates strips immutable ownership and tenant provenance fields', () => {
  const sanitized = sanitizeDealUpdates({
    id: 'hijack-id',
    ownerUid: 'attacker-uid',
    tenantId: 'tenant-evil',
    createdAt: '1999-01-01T00:00:00.000Z',
    projectName: 'Updated Claremont',
    value: 9_500_000,
    assignedTo: ['uid-analyst-2'],
    netAnnualYield: 9.2,
  });

  assert.equal('id' in sanitized, false);
  assert.equal('ownerUid' in sanitized, false);
  assert.equal('tenantId' in sanitized, false);
  assert.equal('createdAt' in sanitized, false);
  assert.equal(sanitized.projectName, 'Updated Claremont');
  assert.equal(sanitized.value, 9_500_000);
  assert.deepEqual(sanitized.assignedTo, ['uid-analyst-2']);
  assert.equal(sanitized.netAnnualYield, 9.2);
});

test('normalizeTenantMembers and formatDealAssignees map UIDs to human-readable names without exposing raw UIDs', () => {
  const members = normalizeTenantMembers([
    { uid: 'uid-analyst-2', displayName: 'Naledi Mokoena', email: 'naledi@acme.co.za', role: 'analyst' },
    { uid: 'uid-owner-1', fullName: 'Thabo Nkosi', email: 'thabo@acme.co.za', role: 'admin' },
    { uid: 'uid-email-only', email: 'ops@acme.co.za' },
  ]);

  assert.equal(members.length, 3);
  const memberMap = buildMemberMap(members);

  assert.equal(
    formatDealAssignees({ ownerUid: 'uid-owner-1', assignedTo: ['uid-analyst-2', 'uid-email-only'] }, memberMap),
    'Naledi Mokoena, ops@acme.co.za',
  );
  assert.equal(
    formatDealAssignees({ ownerUid: 'uid-owner-1', assignedTo: [] }, memberMap),
    'Thabo Nkosi',
  );
  // Unknown raw UID should never leak raw string
  assert.equal(resolveMemberLabel('firebase-uid-99999', memberMap), 'Team member');
});

test('buildDealUpdatePayload recalculates CoCT FY2025 statutory rates when value or zoning changes and omits ownerUid', () => {
  const initial = createInitialEditValues(BASE_DEAL);
  const updatedValues = {
    ...initial,
    projectName: 'Claremont Mixed-Use Tower',
    value: '12000000',
    priority: 'High' as const,
    expectedCloseDate: '2027-03-15',
    notes: 'Commercial rezoning confirmed',
    assignedTo: ['uid-analyst-2', 'uid-owner-1'],
    netAnnualYield: '9.4',
    zoningCode: 'GB7',
    zoningCategory: 'General Business',
    floorFactor: '4.5',
    maxHeightMeters: '25',
    maxCoveragePercent: '80',
    primaryPermittedUses: 'Retail, Residential Flats',
  };

  const payload = buildDealUpdatePayload(BASE_DEAL, updatedValues);
  const expectedMatrix = coctFY2025(12_000_000, 'GB7');

  assert.equal('ownerUid' in payload, false, 'ownerUid must not be present in update payload');
  assert.equal('tenantId' in payload, false, 'tenantId must not be present in update payload');
  assert.equal(payload.projectName, 'Claremont Mixed-Use Tower');
  assert.equal(payload.value, 12_000_000);
  assert.equal(payload.priority, 'High');
  assert.equal(payload.expectedCloseDate, '2027-03-15');
  assert.equal(payload.netAnnualYield, 9.4);
  assert.deepEqual(payload.assignedTo, ['uid-analyst-2', 'uid-owner-1']);
  assert.equal(payload.evidenceDossier?.zoningEnvelope?.zoningCode, 'GB7');
  assert.equal(payload.evidenceDossier?.zoningEnvelope?.floorFactor, 4.5);
  assert.equal(payload.evidenceDossier?.zoningEnvelope?.maxHeightMeters, 25);
  assert.equal(payload.evidenceDossier?.zoningEnvelope?.maxCoveragePercent, 80);
  assert.deepEqual(payload.evidenceDossier?.zoningEnvelope?.primaryPermittedUses, [
    'Retail',
    'Residential Flats',
  ]);
  assert.equal(
    payload.evidenceDossier?.statutoryUnderwriting?.monthlyRatesZar,
    expectedMatrix.monthlyPropertyRatesZar,
  );
  assert.equal(
    payload.evidenceDossier?.statutoryUnderwriting?.totalMonthlyMunicipalCostZar,
    expectedMatrix.totalMonthlyUtilityEstimateZar,
  );
});

test('DealMemoPDFReport renders explicit Unverified indicators instead of silent GR4/15m/60%/8.5% fallbacks', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(DealMemoPDFReport, { deal: BASE_DEAL }));
    });

    const text = dom.window.document.body.textContent ?? '';
    assert.match(text, /Unverified/i, 'Report must show explicit Unverified indicator');
    assert.equal(text.includes('GR4'), false, 'Report must not fabricate GR4 zoning');
    assert.equal(text.includes('15m'), false, 'Report must not fabricate 15m height');
    assert.equal(text.includes('60%'), false, 'Report must not fabricate 60% coverage');
    assert.equal(text.includes('8.5%'), false, 'Report must not fabricate 8.5% net yield');

    // Now render with verified zoning and yield
    const verifiedDeal: DealRecord = {
      ...BASE_DEAL,
      netAnnualYield: 9.75,
      evidenceDossier: {
        snapshotVersion: '1.0',
        capturedAt: '2026-12-26T00:00:00.000Z',
        capturedByUid: 'uid-owner-1',
        parcelId: BASE_DEAL.parcelId,
        statutoryUnderwriting: computeStatutorySnapshot(BASE_DEAL.value, 'MU2'),
        spatialFindings: [],
        dueDiligenceChecklist: [],
        zoningEnvelope: {
          zoningCode: 'MU2',
          category: 'Mixed Use 2',
          floorFactor: 3.0,
          maxHeightMeters: 22,
          maxCoveragePercent: 75,
        },
      },
    };

    await act(async () => {
      root.render(React.createElement(DealMemoPDFReport, { deal: verifiedDeal }));
    });

    const verifiedText = dom.window.document.body.textContent ?? '';
    assert.equal(verifiedText.includes('MU2'), true);
    assert.equal(verifiedText.includes('22m'), true);
    assert.equal(verifiedText.includes('75%'), true);
    assert.equal(verifiedText.includes('9.75%'), true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('KanbanCard displays resolved teammate name, Unverified yield, and triggers onDelete', async () => {
  const { dom, container, cleanup } = setupDom();
  const root = createRoot(container);
  let deleteTriggered = false;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/deals'] },
          React.createElement(KanbanCard, {
            deal: {
              ...BASE_DEAL,
              zoning: 'Unverified',
              monthlyRatesZar: 2500,
              priority: 'Medium',
            },
            stageConfig: {
              id: 'due_diligence',
              label: 'Due Diligence & Audit',
              badge: 'Audit / OSINT',
              color: 'text-primary-400',
              border: 'border-primary-500/30',
              bg: 'bg-primary-500/10',
              text: 'text-primary-300',
            },
            assigneeLabel: 'Naledi Mokoena',
            onSelect: () => {},
            onLocate: () => {},
            onAdvance: () => {},
            onPrev: () => {},
            onDelete: () => {
              deleteTriggered = true;
            },
          }),
        ),
      );
    });

    const text = dom.window.document.body.textContent ?? '';
    assert.equal(text.includes('Naledi Mokoena'), true, 'Card should show resolved teammate name');
    assert.equal(text.includes('uid-analyst-2'), false, 'Card must not expose raw UID');
    assert.equal(text.includes('Yield Unverified'), true, 'Card should indicate unverified yield');

    const deleteBtn = dom.window.document.querySelector(
      'button[aria-label="Delete Claremont Infill"]',
    ) as HTMLButtonElement | null;
    assert.ok(deleteBtn, 'Accessible Delete button must render on KanbanCard');

    await act(async () => {
      deleteBtn.click();
    });

    assert.equal(deleteTriggered, true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
