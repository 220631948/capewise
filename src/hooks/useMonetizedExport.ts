/**
 * ============================================================
 * FILE: src/hooks/useMonetizedExport.ts
 * PURPOSE:
 *   Unified client-side export entitlement and upsell guardrail hook for
 *   authenticated CapeWise workspace pages (tabular CSV/GeoJSON/DXF/JSON
 *   and statutory PDF exports).
 *
 * RESPONSIBILITIES:
 *   - Resolve workspace entitlements via useEntitlement, useOptionalAuth, and PLAN_CATALOG
 *   - Allow paid workspace subscribers (pro, team, enterprise with remaining quota)
 *     and platform super-admins to export full deliverables without friction
 *   - Enforce free-tier row caps on tabular exports and watermarked previews on PDFs
 *   - Track free-tier monthly preview usage against PLAN_CATALOG.free.exportQuota
 *   - Manage ExportUpsellModal open state, denial reason, row-cap metadata, and
 *     deferred preview continuation callbacks
 *
 * ARCHITECTURE ROLE:
 *   Shared monetization hook consumed by ComparePage, DealsPage, ImportPage,
 *   HeritagePage, PlanningPage, and RezoningWizard. Complements server-side
 *   entitlement middleware and BillingEntitlementResolver.
 *
 * KEY ELEMENTS:
 *   - useMonetizedExport
 *   - evaluateMonetizedExportAccess (pure decision helper for unit tests)
 *   - ExportUpsellReason, MonetizedExportDecision, MonetizedExportState
 *
 * DEPENDENCIES:
 *   - react (useCallback, useMemo, useRef, useState)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/hooks/useEntitlement (useEntitlement)
 *   - @/services/billing/planCatalog (PLAN_CATALOG, isPaidPlanTier)
 *
 * DATA FLOW:
 *   Input: featureKey, exportLabel, exportKind ('tabular' | 'pdf'), freeRowCap, sg26
 *   Output: entitlement status, guardTabularExport / guardPdfExport, upsellModalProps
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unified export paywall and upsell guardrail hook.
 * ============================================================
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useEntitlement } from '@/hooks/useEntitlement';
import { PLAN_CATALOG, isPaidPlanTier } from '@/services/billing/planCatalog';
import type { PlanTier } from '@/services/billing/types';

export type ExportUpsellReason =
  | 'SUBSCRIPTION_REQUIRED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'TIER_UPGRADE_REQUIRED'
  | 'QUOTA_EXHAUSTED'
  | 'ROW_CAP_APPLIED'
  | 'WATERMARK_PREVIEW'
  | 'FREE_CAP_REACHED';

export interface RowCapInfo {
  cappedCount: number;
  totalCount: number;
}

export interface EvaluateMonetizedExportInput {
  isSuperAdmin: boolean;
  isEntitled: boolean;
  planId: string | null;
  exportsUsed: number | null;
  exportQuota: number | null;
  quotaExhausted: boolean;
  localFreeExportsUsed: number;
  exportKind: 'tabular' | 'pdf';
  totalRows?: number;
  freeRowCap?: number;
}

export interface MonetizedExportDecision {
  allowedImmediately: boolean;
  hasPaidAccess: boolean;
  shouldWatermark: boolean;
  effectiveRowLimit: number | null;
  canContinuePreview: boolean;
  reason: ExportUpsellReason | null;
  resolvedPlanId: PlanTier;
  resolvedExportsUsed: number;
  resolvedExportQuota: number;
  remainingExports: number;
  rowCapInfo: RowCapInfo | null;
}

export const DEFAULT_FREE_ROW_CAP = 5;
export const FREE_PREVIEW_WATERMARK_TEXT = 'ADVISORY PREVIEW - FREE TIER';

export function buildUpsellBillingUrl(
  planId: 'pro' | 'team',
  featureKey: string,
  erfNumber?: string
): string {
  const params = new URLSearchParams({
    tab: 'billing',
    plan: planId,
    source: featureKey || 'export_upsell',
  });
  if (erfNumber && erfNumber.trim()) {
    params.set('erf', erfNumber.trim());
  }
  return `/app/settings?${params.toString()}`;
}

const FREE_USAGE_STORAGE_PREFIX = 'capewise_free_exports_';

function getCurrentMonthKey(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${FREE_USAGE_STORAGE_PREFIX}${year}-${month}`;
}

export function readLocalFreeExportsUsed(tenantId?: string | null): number {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 0;
  }
  try {
    const scope = tenantId && tenantId.trim() ? tenantId.trim() : 'default';
    const raw = window.localStorage.getItem(`${getCurrentMonthKey()}_${scope}`);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function incrementLocalFreeExportsUsed(tenantId?: string | null): number {
  const next = readLocalFreeExportsUsed(tenantId) + 1;
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      const scope = tenantId && tenantId.trim() ? tenantId.trim() : 'default';
      window.localStorage.setItem(`${getCurrentMonthKey()}_${scope}`, String(next));
    } catch {
      // Storage unavailable (private mode); keep in-memory count only.
    }
  }
  return next;
}

/**
 * Pure entitlement evaluation helper for both tabular and statutory PDF exports.
 * Tested directly in unit suites to verify all free, paid, quota, and super-admin paths.
 */
export function evaluateMonetizedExportAccess(
  input: EvaluateMonetizedExportInput
): MonetizedExportDecision {
  const freeQuota = PLAN_CATALOG.free.exportQuota;
  const resolvedPlanId: PlanTier = isPaidPlanTier(input.planId) ? input.planId : 'free';
  const defaultQuotaForPlan = PLAN_CATALOG[resolvedPlanId].exportQuota;

  // 1. Platform super-admin bypasses paywall friction
  if (input.isSuperAdmin) {
    const enterpriseQuota = PLAN_CATALOG.enterprise.exportQuota;
    return {
      allowedImmediately: true,
      hasPaidAccess: true,
      shouldWatermark: false,
      effectiveRowLimit: null,
      canContinuePreview: false,
      reason: null,
      resolvedPlanId: 'enterprise',
      resolvedExportsUsed: input.exportsUsed ?? 0,
      resolvedExportQuota: input.exportQuota ?? enterpriseQuota,
      remainingExports: Math.max(0, (input.exportQuota ?? enterpriseQuota) - (input.exportsUsed ?? 0)),
      rowCapInfo: null,
    };
  }

  // 2. Paid subscription with exhausted monthly quota
  if (input.quotaExhausted) {
    const quota = input.exportQuota ?? defaultQuotaForPlan;
    const used = input.exportsUsed ?? quota;
    return {
      allowedImmediately: false,
      hasPaidAccess: false,
      shouldWatermark: false,
      effectiveRowLimit: 0,
      canContinuePreview: false,
      reason: 'QUOTA_EXHAUSTED',
      resolvedPlanId,
      resolvedExportsUsed: used,
      resolvedExportQuota: quota,
      remainingExports: 0,
      rowCapInfo: null,
    };
  }

  // 3. Active paid subscription (or per-parcel entitlement) within monthly quota
  if (input.isEntitled) {
    const quota = input.exportQuota ?? defaultQuotaForPlan;
    const used = input.exportsUsed ?? 0;
    return {
      allowedImmediately: true,
      hasPaidAccess: true,
      shouldWatermark: false,
      effectiveRowLimit: null,
      canContinuePreview: false,
      reason: null,
      resolvedPlanId: isPaidPlanTier(input.planId) ? input.planId : 'pro',
      resolvedExportsUsed: used,
      resolvedExportQuota: quota,
      remainingExports: Math.max(0, quota - used),
      rowCapInfo: null,
    };
  }

  // 4. Free-tier evaluation
  const used = Math.max(input.exportsUsed ?? 0, input.localFreeExportsUsed);
  const quota = input.exportQuota ?? freeQuota;
  const remaining = Math.max(0, quota - used);

  if (remaining <= 0) {
    return {
      allowedImmediately: false,
      hasPaidAccess: false,
      shouldWatermark: true,
      effectiveRowLimit: 0,
      canContinuePreview: false,
      reason: 'FREE_CAP_REACHED',
      resolvedPlanId: 'free',
      resolvedExportsUsed: used,
      resolvedExportQuota: quota,
      remainingExports: 0,
      rowCapInfo: null,
    };
  }

  if (input.exportKind === 'pdf') {
    return {
      allowedImmediately: false,
      hasPaidAccess: false,
      shouldWatermark: true,
      effectiveRowLimit: null,
      canContinuePreview: true,
      reason: 'WATERMARK_PREVIEW',
      resolvedPlanId: 'free',
      resolvedExportsUsed: used,
      resolvedExportQuota: quota,
      remainingExports: remaining,
      rowCapInfo: null,
    };
  }

  const rowCap = Math.max(1, input.freeRowCap ?? DEFAULT_FREE_ROW_CAP);
  const totalRows = Math.max(0, input.totalRows ?? 0);

  if (totalRows > rowCap) {
    return {
      allowedImmediately: false,
      hasPaidAccess: false,
      shouldWatermark: false,
      effectiveRowLimit: rowCap,
      canContinuePreview: true,
      reason: 'ROW_CAP_APPLIED',
      resolvedPlanId: 'free',
      resolvedExportsUsed: used,
      resolvedExportQuota: quota,
      remainingExports: remaining,
      rowCapInfo: {
        cappedCount: rowCap,
        totalCount: totalRows,
      },
    };
  }

  return {
    allowedImmediately: true,
    hasPaidAccess: false,
    shouldWatermark: false,
    effectiveRowLimit: rowCap,
    canContinuePreview: true,
    reason: null,
    resolvedPlanId: 'free',
    resolvedExportsUsed: used,
    resolvedExportQuota: quota,
    remainingExports: remaining,
    rowCapInfo: null,
  };
}

export interface UseMonetizedExportOptions {
  featureKey: string;
  exportLabel: string;
  freeRowCap?: number;
  sg26?: string;
}

export interface UpsellModalTriggerState {
  isOpen: boolean;
  reason: ExportUpsellReason;
  rowCapInfo: RowCapInfo | null;
  previewActionLabel?: string;
  canContinuePreview: boolean;
  errorMessage?: string | null;
}

export function useMonetizedExport({
  featureKey,
  exportLabel,
  freeRowCap = DEFAULT_FREE_ROW_CAP,
  sg26,
}: UseMonetizedExportOptions) {
  const auth = useOptionalAuth();
  const isSuperAdmin = Boolean(
    auth?.role === 'super_admin' ||
      (typeof auth?.isSuperAdmin === 'function' ? auth.isSuperAdmin() : false)
  );
  const tenantId =
    typeof auth?.claims?.tenantId === 'string' && auth.claims.tenantId.trim().length > 0
      ? auth.claims.tenantId
      : null;

  const effectiveSg26 = (sg26 && sg26.trim()) || `workspace:${featureKey}`;

  const entitlement = useEntitlement({
    sg26: effectiveSg26,
    featureKey,
  });

  const [localFreeUsed, setLocalFreeUsed] = useState<number>(() =>
    readLocalFreeExportsUsed(tenantId)
  );
  const [upsellState, setUpsellState] = useState<UpsellModalTriggerState>({
    isOpen: false,
    reason: 'SUBSCRIPTION_REQUIRED',
    rowCapInfo: null,
    canContinuePreview: false,
    errorMessage: null,
  });
  const pendingPreviewActionRef = useRef<(() => void | Promise<void>) | null>(null);

  const recordFreePreviewExport = useCallback(() => {
    const next = incrementLocalFreeExportsUsed(tenantId);
    setLocalFreeUsed(next);
    return next;
  }, [tenantId]);

  const baseDecision = useMemo(
    () =>
      evaluateMonetizedExportAccess({
        isSuperAdmin,
        isEntitled: entitlement.isEntitled,
        planId: entitlement.planId,
        exportsUsed: entitlement.exportsUsed,
        exportQuota: entitlement.exportQuota,
        quotaExhausted: entitlement.quotaExhausted,
        localFreeExportsUsed: localFreeUsed,
        exportKind: 'pdf',
        freeRowCap,
      }),
    [
      isSuperAdmin,
      entitlement.isEntitled,
      entitlement.planId,
      entitlement.exportsUsed,
      entitlement.exportQuota,
      entitlement.quotaExhausted,
      localFreeUsed,
      freeRowCap,
    ]
  );

  const closeUpsell = useCallback(() => {
    pendingPreviewActionRef.current = null;
    setUpsellState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const openUpsell = useCallback(
    (params: {
      reason: ExportUpsellReason;
      rowCapInfo?: RowCapInfo | null;
      previewActionLabel?: string;
      canContinuePreview?: boolean;
      errorMessage?: string | null;
      onContinuePreview?: () => void | Promise<void>;
    }) => {
      pendingPreviewActionRef.current = params.onContinuePreview ?? null;
      setUpsellState({
        isOpen: true,
        reason: params.reason,
        rowCapInfo: params.rowCapInfo ?? null,
        previewActionLabel: params.previewActionLabel,
        canContinuePreview: Boolean(params.canContinuePreview && params.onContinuePreview),
        errorMessage: params.errorMessage ?? null,
      });
    },
    []
  );

  const handleContinuePreview = useCallback(() => {
    const action = pendingPreviewActionRef.current;
    pendingPreviewActionRef.current = null;
    setUpsellState((prev) => ({ ...prev, isOpen: false }));
    if (action) {
      recordFreePreviewExport();
      void action();
    }
  }, [recordFreePreviewExport]);

  /**
   * Guards a tabular dataset export (CSV, GeoJSON, DXF, JSON).
   * - Paid subscribers and super-admins run `onExport(rows, { isPreview: false })` immediately.
   * - Free-tier users within the row cap and monthly cap run `onExport(rows, { isPreview: true })` immediately.
   * - Free-tier users exceeding `freeRowCap` open ExportUpsellModal with an option to export the capped slice.
   * - Exhausted free or paid quotas open ExportUpsellModal without preview bypass.
   */
  const runTabularExport = useCallback(
    async <T,>(
      rows: T[],
      onExport: (rowsToExport: T[], meta: { isPreview: boolean; capped: boolean }) => void | Promise<void>
    ): Promise<{ exported: boolean; capped: boolean }> => {
      const decision = evaluateMonetizedExportAccess({
        isSuperAdmin,
        isEntitled: entitlement.isEntitled,
        planId: entitlement.planId,
        exportsUsed: entitlement.exportsUsed,
        exportQuota: entitlement.exportQuota,
        quotaExhausted: entitlement.quotaExhausted,
        localFreeExportsUsed: localFreeUsed,
        exportKind: 'tabular',
        totalRows: rows.length,
        freeRowCap,
      });

      if (decision.allowedImmediately) {
        if (!decision.hasPaidAccess) {
          recordFreePreviewExport();
        }
        await onExport(rows, { isPreview: !decision.hasPaidAccess, capped: false });
        return { exported: true, capped: false };
      }

      if (decision.canContinuePreview && decision.effectiveRowLimit) {
        const cappedRows = rows.slice(0, decision.effectiveRowLimit);
        openUpsell({
          reason: decision.reason ?? 'ROW_CAP_APPLIED',
          rowCapInfo: decision.rowCapInfo,
          canContinuePreview: true,
          previewActionLabel: `Download preview (first ${cappedRows.length} rows)`,
          onContinuePreview: () => onExport(cappedRows, { isPreview: true, capped: true }),
        });
        return { exported: false, capped: true };
      }

      openUpsell({
        reason: decision.reason ?? 'FREE_CAP_REACHED',
        rowCapInfo: null,
        canContinuePreview: false,
      });
      return { exported: false, capped: true };
    },
    [
      isSuperAdmin,
      entitlement.isEntitled,
      entitlement.planId,
      entitlement.exportsUsed,
      entitlement.exportQuota,
      entitlement.quotaExhausted,
      localFreeUsed,
      freeRowCap,
      recordFreePreviewExport,
      openUpsell,
    ]
  );

  /**
   * Guards a statutory PDF export.
   * - Paid subscribers and super-admins run `onExport({ watermark: false })` immediately.
   * - Free-tier users under monthly cap receive a watermarked preview PDF immediately,
   *   increment local free preview usage, and see ExportUpsellModal to upgrade.
   * - Exhausted free or paid quotas block export and open ExportUpsellModal without preview bypass.
   */
  const runPdfExport = useCallback(
    async (
      onExport: (meta: { watermark: boolean | string }) => void | Promise<void>,
      _previewLabel?: string
    ): Promise<{ exported: boolean; watermarked: boolean }> => {
      const decision = evaluateMonetizedExportAccess({
        isSuperAdmin,
        isEntitled: entitlement.isEntitled,
        planId: entitlement.planId,
        exportsUsed: entitlement.exportsUsed,
        exportQuota: entitlement.exportQuota,
        quotaExhausted: entitlement.quotaExhausted,
        localFreeExportsUsed: localFreeUsed,
        exportKind: 'pdf',
        freeRowCap,
      });

      if (decision.allowedImmediately) {
        await onExport({ watermark: false });
        return { exported: true, watermarked: false };
      }

      if (decision.canContinuePreview) {
        recordFreePreviewExport();
        await onExport({ watermark: FREE_PREVIEW_WATERMARK_TEXT });
        openUpsell({
          reason: decision.reason ?? 'WATERMARK_PREVIEW',
          canContinuePreview: false,
        });
        return { exported: true, watermarked: true };
      }

      openUpsell({
        reason: decision.reason ?? 'FREE_CAP_REACHED',
        canContinuePreview: false,
      });
      return { exported: false, watermarked: true };
    },
    [
      isSuperAdmin,
      entitlement.isEntitled,
      entitlement.planId,
      entitlement.exportsUsed,
      entitlement.exportQuota,
      entitlement.quotaExhausted,
      localFreeUsed,
      freeRowCap,
      recordFreePreviewExport,
      openUpsell,
    ]
  );

  const upsellModalProps = useMemo(
    () => ({
      isOpen: upsellState.isOpen,
      onClose: closeUpsell,
      exportLabel,
      featureKey,
      reason: upsellState.reason,
      planId: baseDecision.resolvedPlanId,
      exportsUsed: baseDecision.resolvedExportsUsed,
      exportQuota: baseDecision.resolvedExportQuota,
      rowCapInfo: upsellState.rowCapInfo,
      errorMessage: upsellState.errorMessage,
      previewActionLabel: upsellState.previewActionLabel,
      onContinuePreview: upsellState.canContinuePreview ? handleContinuePreview : undefined,
    }),
    [
      upsellState,
      closeUpsell,
      exportLabel,
      featureKey,
      baseDecision.resolvedPlanId,
      baseDecision.resolvedExportsUsed,
      baseDecision.resolvedExportQuota,
      handleContinuePreview,
    ]
  );

  return {
    isEntitled: baseDecision.hasPaidAccess,
    isSuperAdmin,
    isLoading: entitlement.isLoading,
    planId: baseDecision.resolvedPlanId,
    exportsUsed: baseDecision.resolvedExportsUsed,
    exportQuota: baseDecision.resolvedExportQuota,
    remainingExports: baseDecision.remainingExports,
    quotaExhausted: entitlement.quotaExhausted || baseDecision.remainingExports <= 0,
    freeRowCap,
    isUpsellOpen: upsellState.isOpen,
    openUpsell,
    closeUpsell,
    runTabularExport,
    runPdfExport,
    upsellModalProps,
    checkStatus: entitlement.checkStatus,
  };
}
