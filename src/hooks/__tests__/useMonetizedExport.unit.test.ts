/**
 * ============================================================
 * FILE: src/hooks/__tests__/useMonetizedExport.unit.test.ts
 * PURPOSE:
 *   Unit tests for useMonetizedExport pure entitlement evaluation logic
 *   (evaluateMonetizedExportAccess) and billing URL builder (buildUpsellBillingUrl).
 *
 * RESPONSIBILITIES:
 *   - Verify super_admin bypasses caps and watermarks
 *   - Verify active paid tiers (pro, team, enterprise) within quota export without friction
 *   - Verify exhausted paid quotas block export with QUOTA_EXHAUSTED and no preview bypass
 *   - Verify free-tier tabular row caps (ROW_CAP_APPLIED) and under-cap allowance
 *   - Verify free-tier statutory PDF exports trigger WATERMARK_PREVIEW
 *   - Verify free-tier monthly quota exhaustion triggers FREE_CAP_REACHED without preview bypass
 *   - Verify buildUpsellBillingUrl formats /app/settings?tab=billing query params
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpsellBillingUrl,
  evaluateMonetizedExportAccess,
} from '@/hooks/useMonetizedExport';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

describe('evaluateMonetizedExportAccess', () => {
  it('allows super_admin immediate full unwatermarked access', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: true,
      isEntitled: false,
      planId: 'free',
      exportsUsed: 0,
      exportQuota: null,
      quotaExhausted: false,
      localFreeExportsUsed: 99,
      exportKind: 'tabular',
      totalRows: 500,
      freeRowCap: 5,
    });

    assert.equal(decision.allowedImmediately, true);
    assert.equal(decision.hasPaidAccess, true);
    assert.equal(decision.shouldWatermark, false);
    assert.equal(decision.effectiveRowLimit, null);
    assert.equal(decision.resolvedPlanId, 'enterprise');
    assert.equal(decision.reason, null);
  });

  it('allows active paid workspace subscribers (pro, team, enterprise) within monthly quota', () => {
    for (const tier of ['pro', 'team', 'enterprise'] as const) {
      const decision = evaluateMonetizedExportAccess({
        isSuperAdmin: false,
        isEntitled: true,
        planId: tier,
        exportsUsed: 4,
        exportQuota: PLAN_CATALOG[tier].exportQuota,
        quotaExhausted: false,
        localFreeExportsUsed: 0,
        exportKind: 'pdf',
        totalRows: 100,
        freeRowCap: 5,
      });

      assert.equal(decision.allowedImmediately, true, `${tier} should allow immediate export`);
      assert.equal(decision.hasPaidAccess, true);
      assert.equal(decision.shouldWatermark, false);
      assert.equal(decision.effectiveRowLimit, null);
      assert.equal(decision.resolvedPlanId, tier);
      assert.equal(decision.remainingExports, PLAN_CATALOG[tier].exportQuota - 4);
    }
  });

  it('blocks paid subscribers whose monthly quota is exhausted with QUOTA_EXHAUSTED', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: false,
      isEntitled: false,
      planId: 'pro',
      exportsUsed: PLAN_CATALOG.pro.exportQuota,
      exportQuota: PLAN_CATALOG.pro.exportQuota,
      quotaExhausted: true,
      localFreeExportsUsed: 0,
      exportKind: 'tabular',
      totalRows: 20,
      freeRowCap: 5,
    });

    assert.equal(decision.allowedImmediately, false);
    assert.equal(decision.hasPaidAccess, false);
    assert.equal(decision.canContinuePreview, false);
    assert.equal(decision.reason, 'QUOTA_EXHAUSTED');
    assert.equal(decision.remainingExports, 0);
  });

  it('enforces free-tier row caps on tabular datasets exceeding freeRowCap', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: false,
      isEntitled: false,
      planId: 'free',
      exportsUsed: 1,
      exportQuota: PLAN_CATALOG.free.exportQuota,
      quotaExhausted: false,
      localFreeExportsUsed: 1,
      exportKind: 'tabular',
      totalRows: 25,
      freeRowCap: 5,
    });

    assert.equal(decision.allowedImmediately, false);
    assert.equal(decision.hasPaidAccess, false);
    assert.equal(decision.canContinuePreview, true);
    assert.equal(decision.effectiveRowLimit, 5);
    assert.equal(decision.reason, 'ROW_CAP_APPLIED');
    assert.deepEqual(decision.rowCapInfo, { cappedCount: 5, totalCount: 25 });
    assert.equal(decision.remainingExports, PLAN_CATALOG.free.exportQuota - 1);
  });

  it('allows free-tier tabular export immediately when row count is within freeRowCap and quota remains', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: false,
      isEntitled: false,
      planId: 'free',
      exportsUsed: 0,
      exportQuota: PLAN_CATALOG.free.exportQuota,
      quotaExhausted: false,
      localFreeExportsUsed: 0,
      exportKind: 'tabular',
      totalRows: 3,
      freeRowCap: 5,
    });

    assert.equal(decision.allowedImmediately, true);
    assert.equal(decision.hasPaidAccess, false);
    assert.equal(decision.reason, null);
    assert.equal(decision.rowCapInfo, null);
  });

  it('requires watermarked preview prompt for free-tier statutory PDF exports', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: false,
      isEntitled: false,
      planId: 'free',
      exportsUsed: 2,
      exportQuota: PLAN_CATALOG.free.exportQuota,
      quotaExhausted: false,
      localFreeExportsUsed: 2,
      exportKind: 'pdf',
    });

    assert.equal(decision.allowedImmediately, false);
    assert.equal(decision.shouldWatermark, true);
    assert.equal(decision.canContinuePreview, true);
    assert.equal(decision.reason, 'WATERMARK_PREVIEW');
    assert.equal(decision.remainingExports, 3);
  });

  it('blocks free-tier exports without preview bypass once monthly free quota is reached', () => {
    const decision = evaluateMonetizedExportAccess({
      isSuperAdmin: false,
      isEntitled: false,
      planId: 'free',
      exportsUsed: 0,
      exportQuota: null,
      quotaExhausted: false,
      localFreeExportsUsed: PLAN_CATALOG.free.exportQuota,
      exportKind: 'pdf',
    });

    assert.equal(decision.allowedImmediately, false);
    assert.equal(decision.canContinuePreview, false);
    assert.equal(decision.reason, 'FREE_CAP_REACHED');
    assert.equal(decision.remainingExports, 0);
  });
});

describe('buildUpsellBillingUrl', () => {
  it('builds canonical /app/settings?tab=billing URLs with plan, source, and optional erf', () => {
    assert.equal(
      buildUpsellBillingUrl('pro', 'objection-pack', '1029'),
      '/app/settings?tab=billing&plan=pro&source=objection-pack&erf=1029'
    );
    assert.equal(
      buildUpsellBillingUrl('team', 'deals-export'),
      '/app/settings?tab=billing&plan=team&source=deals-export'
    );
  });
});
