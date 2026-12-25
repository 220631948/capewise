/**
 * ============================================================
 * FILE: src/pages/app/__tests__/intersectDealHandler.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MapPage's intersect deal creation handler and static
 *   verification that the orphaned capewise:create-deal event fallback
 *   and false "Deal Created From Intersect" toast have been removed.
 *
 * RESPONSIBILITIES:
 *   - Verify rejected createDeal emits destructive toast with recovery action
 *   - Verify no "Deal Created From Intersect" toast or capewise:create-deal event fires
 *   - Verify recovery action opens AddDealDialog with the exact failed payload
 *   - Verify successful createDeal emits a single "Deal Saved to Pipeline" toast
 *   - Verify MapPage, DealsPage, and ArcGisSpatialGeoprocessingHUD contain no capewise:create-deal references
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/app/map/intersectDealHandler.ts,
 *   src/pages/app/MapPage.tsx, and src/pages/app/DealsPage.tsx.
 *
 * KEY ELEMENTS:
 *   - executeIntersectCreateDeal behavioral tests
 *   - Static source contract checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../map/intersectDealHandler, @/hooks/useDeals
 *
 * DATA FLOW:
 *   Input: intersect deal payloads and mock createDeal/toast callbacks
 *   Output: assertions on toast variants, recovery callback payload, and window events
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit tests for map intersect deal creation failure recovery.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/pages/app/__tests__/intersectDealHandler.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  executeIntersectCreateDeal,
  type IntersectDealPayload,
  type IntersectToastPayload,
} from '../map/intersectDealHandler';
import { DealMutationError } from '@/hooks/useDeals';

const SAMPLE_INTERSECT_PAYLOAD: IntersectDealPayload = {
  parcelId: 'erf-9012',
  projectName: 'Woodstock Multi-Parcel Assembly (3 Erven)',
  address: 'Woodstock Cadastre Assembly (Erf 9012, Erf 9013, Erf 9014)',
  value: 12500000,
  notes: 'Zoning: MU2 • Total Area: 1,850 m²',
};

test('executeIntersectCreateDeal emits destructive toast with recovery action and no window event on rejection', async () => {
  const toasts: IntersectToastPayload[] = [];
  const recoveredPayloads: IntersectDealPayload[] = [];
  let legacyEventFired = false;

  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    dispatchEvent: (evt: { type?: string }) => {
      if (evt?.type === 'capewise:create-deal') {
        legacyEventFired = true;
      }
      return true;
    },
  };

  try {
    const ok = await executeIntersectCreateDeal({
      dealData: SAMPLE_INTERSECT_PAYLOAD,
      createDeal: async () => {
        throw new DealMutationError(
          'create',
          'FirebaseError: Missing or insufficient permissions. (permission-denied)'
        );
      },
      toast: (payload) => {
        toasts.push(payload);
      },
      onOpenRecoveryDialog: (payload) => {
        recoveredPayloads.push(payload);
      },
    });

    assert.equal(ok, false);
    assert.equal(legacyEventFired, false, 'capewise:create-deal event must never fire');
    assert.equal(toasts.length, 1, 'exactly one toast should fire on failure');
    assert.equal(toasts[0].variant, 'destructive');
    assert.equal(toasts[0].title, 'Could Not Save Deal');
    assert.notEqual(toasts[0].title, 'Deal Created From Intersect');
    assert.match(String(toasts[0].description ?? ''), /permission/i);
    assert.doesNotMatch(String(toasts[0].description ?? ''), /FirebaseError|permission-denied/i);

    // Trigger recovery ToastAction onClick and verify payload is handed to AddDealDialog
    const actionElement = toasts[0].action as unknown as { props?: { onClick?: () => void } };
    assert.equal(
      typeof actionElement?.props?.onClick,
      'function',
      'destructive toast must include a recovery action'
    );
    actionElement.props!.onClick!();

    assert.deepEqual(recoveredPayloads, [SAMPLE_INTERSECT_PAYLOAD]);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('executeIntersectCreateDeal emits a single success toast when createDeal resolves', async () => {
  const toasts: IntersectToastPayload[] = [];
  let recoveryOpened = false;

  const ok = await executeIntersectCreateDeal({
    dealData: SAMPLE_INTERSECT_PAYLOAD,
    createDeal: async () => 'deal-9012',
    toast: (payload) => {
      toasts.push(payload);
    },
    onOpenRecoveryDialog: () => {
      recoveryOpened = true;
    },
  });

  assert.equal(ok, true);
  assert.equal(recoveryOpened, false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, 'Deal Saved to Pipeline');
  assert.notEqual(toasts[0].variant, 'destructive');
});

test('MapPage, DealsPage, and ArcGisSpatialGeoprocessingHUD contain no orphaned capewise:create-deal event references', () => {
  const repoRoot = process.cwd();
  const files = [
    'src/pages/app/MapPage.tsx',
    'src/pages/app/DealsPage.tsx',
    'src/components/map/ArcGisSpatialGeoprocessingHUD.tsx',
  ];

  for (const relPath of files) {
    const src = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
    assert.equal(
      src.includes('capewise:create-deal'),
      false,
      `${relPath} must not reference capewise:create-deal`
    );
    assert.equal(
      src.includes('Deal Created From Intersect'),
      false,
      `${relPath} must not emit false "Deal Created From Intersect" toast`
    );
  }
});
