/**
 * ============================================================
 * FILE: src/components/commercial/ExportUpsellModal.tsx
 * PURPOSE:
 *   Accessible, lazy-loaded export paywall and upgrade dialog shared across
 *   all authenticated CapeWise workspace export flows.
 *
 * RESPONSIBILITIES:
 *   - Render contextual messaging for free-tier row caps, watermarked PDF
 *     previews, exhausted monthly quotas, and HTTP 402/403 entitlement errors
 *   - Read canonical ZAR prices and monthly quotas exclusively from PLAN_CATALOG
 *     and DOSSIER_TIERS (never hardcoded in pages)
 *   - Respect COCT_COMMERCIAL_CLEARANCE_APPROVED by framing paid plans around
 *     CapeWise workflow exports, cryptographic verification sealing, and
 *     statutory formatting rather than municipal data redistribution
 *   - Provide WCAG 2.2 AA accessibility via shared Radix Dialog, 44px minimum
 *     interactive targets, keyboard focus trap, and icon+text state indicators
 *   - Route upgrade actions cleanly to /app/settings?tab=billing (or custom
 *     single-pack checkout callback)
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded commercial upsell component consumed by ParcelDetailPage,
 *   ValuationAppealsPage, ComparePage, DealsPage, ImportPage, HeritagePage,
 *   PlanningPage, and RezoningWizard.
 *
 * KEY ELEMENTS:
 *   - ExportUpsellModal
 *   - ExportUpsellModalProps
 *   - buildUpsellBillingUrl
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui/Dialog (Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter)
 *   - @/components/ui/Button (Button)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - @/layouts/useCommercialCheckoutRouting (COMMERCIAL_CHECKOUT_EVENT)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: ExportUpsellModalProps (isOpen, reason, planId, exportsUsed, exportQuota, callbacks)
 *   Output: Upgrade navigation, optional single-pack checkout, or capped/watermarked preview download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial accessible ExportUpsellModal component using semantic theme tokens.
 * ============================================================
 */

import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { COMMERCIAL_CHECKOUT_EVENT } from '@/layouts/useCommercialCheckoutRouting';
import type { ExportUpsellReason, RowCapInfo } from '@/hooks/useMonetizedExport';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export interface ExportUpsellModalProps {
  isOpen: boolean;
  onClose: () => void;
  exportLabel: string;
  featureKey: string;
  reason: ExportUpsellReason;
  planId?: string | null;
  exportsUsed?: number | null;
  exportQuota?: number | null;
  rowCapInfo?: RowCapInfo | null;
  errorMessage?: string | null;
  previewActionLabel?: string;
  onContinuePreview?: () => void;
  singlePackLabel?: string;
  onPurchaseSinglePack?: () => void;
  erfNumber?: string;
  onNavigateUpgrade?: (planId: 'pro' | 'team') => void;
}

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

function getReasonHeadline(reason: ExportUpsellReason, exportLabel: string): string {
  switch (reason) {
    case 'QUOTA_EXHAUSTED':
      return `Monthly export quota reached for ${exportLabel}`;
    case 'FREE_CAP_REACHED':
      return `Free plan export limit reached`;
    case 'ROW_CAP_APPLIED':
      return `Unlock full dataset export for ${exportLabel}`;
    case 'WATERMARK_PREVIEW':
      return `Unlock unlimited exports + sealed dossiers`;
    case 'SUBSCRIPTION_INACTIVE':
      return `Reactivate your workspace plan to export ${exportLabel}`;
    case 'TIER_UPGRADE_REQUIRED':
      return `Upgrade your plan to unlock ${exportLabel}`;
    case 'SUBSCRIPTION_REQUIRED':
    default:
      return `Unlock unlimited exports + sealed dossiers`;
  }
}

function getReasonDescription(
  reason: ExportUpsellReason,
  exportLabel: string,
  rowCapInfo?: RowCapInfo | null,
  errorMessage?: string | null
): string {
  if (errorMessage && errorMessage.trim()) {
    return errorMessage.trim();
  }
  switch (reason) {
    case 'QUOTA_EXHAUSTED':
      return `Your workspace has used all monthly exports included in its current plan. Upgrade to expand monthly workflow export capacity immediately.`;
    case 'FREE_CAP_REACHED':
      return `Your free Pilot workspace has reached its monthly preview limit (${PLAN_CATALOG.free.exportQuota} exports). Upgrade to Pro or Team for higher monthly quotas and unwatermarked deliverables.`;
    case 'ROW_CAP_APPLIED':
      return rowCapInfo
        ? `Free Pilot exports are capped at ${rowCapInfo.cappedCount} of ${rowCapInfo.totalCount} records for ${exportLabel}. Upgrade to Pro or Team to export complete datasets without row limits.`
        : `Free Pilot tabular exports are capped. Upgrade to Pro or Team to export full datasets without row limits.`;
    case 'WATERMARK_PREVIEW':
      return `Free Pilot PDFs include an advisory preview watermark. Upgrade to Pro or Team for unwatermarked CapeWise workflow exports, statutory formatting, and cryptographically sealed dossiers.`;
    case 'SUBSCRIPTION_INACTIVE':
      return `Your workspace subscription is currently inactive. Renew in Billing Settings to resume ${exportLabel} exports.`;
    case 'TIER_UPGRADE_REQUIRED':
      return `${exportLabel} requires a paid workspace plan or single-parcel pack. Choose an option below to continue.`;
    case 'SUBSCRIPTION_REQUIRED':
    default:
      return `Upgrade to a paid CapeWise workspace plan for unwatermarked workflow exports, statutory formatting, and cryptographically sealed dossiers.`;
  }
}

export const ExportUpsellModal: React.FC<ExportUpsellModalProps> = ({
  isOpen,
  onClose,
  exportLabel,
  featureKey,
  reason,
  planId,
  exportsUsed,
  exportQuota,
  rowCapInfo,
  errorMessage,
  previewActionLabel,
  onContinuePreview,
  singlePackLabel,
  onPurchaseSinglePack,
  erfNumber,
  onNavigateUpgrade,
}) => {
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;
  const tier1 = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  const resolvedPlanKey =
    planId === 'pro' || planId === 'team' || planId === 'enterprise' || planId === 'free'
      ? planId
      : 'free';
  const currentPlanDef = PLAN_CATALOG[resolvedPlanKey];
  const resolvedQuota =
    typeof exportQuota === 'number' && exportQuota > 0 ? exportQuota : currentPlanDef.exportQuota;
  const resolvedUsed = typeof exportsUsed === 'number' && exportsUsed >= 0 ? exportsUsed : 0;
  const remainingExports = Math.max(0, resolvedQuota - resolvedUsed);
  const isQuotaDepleted = remainingExports === 0 || reason === 'QUOTA_EXHAUSTED' || reason === 'FREE_CAP_REACHED';

  const handleUpgradeSelect = (targetPlan: 'pro' | 'team') => {
    if (onNavigateUpgrade) {
      onNavigateUpgrade(targetPlan);
      onClose();
      return;
    }

    if (typeof window !== 'undefined') {
      const event = new CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
        detail: {
          plan: targetPlan,
          feature: featureKey,
          erf: erfNumber,
        },
      });
      window.dispatchEvent(event);
    }
    onClose();
  };

  const headline = getReasonHeadline(reason, exportLabel);
  const description = getReasonDescription(reason, exportLabel, rowCapInfo, errorMessage);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="2xl"
        className="bg-elevated border-border-default text-fg-primary"
        aria-describedby="export-upsell-description"
      >
        <DialogHeader className="space-y-2 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                isQuotaDepleted
                  ? 'inline-flex items-center gap-1.5 rounded-full bg-state-warning-bg px-2.5 py-1 text-xs font-semibold text-state-warning border border-state-warning/30'
                  : 'inline-flex items-center gap-1.5 rounded-full bg-state-info-bg px-2.5 py-1 text-xs font-semibold text-state-info border border-state-info/30'
              }
            >
              {isQuotaDepleted ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{currentPlanDef.name}</span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-mono font-medium text-fg-secondary border border-border-default">
              <span>
                {remainingExports} of {resolvedQuota} monthly exports remaining
              </span>
            </span>
          </div>

          <DialogTitle className="text-xl font-bold text-fg-primary">
            {headline}
          </DialogTitle>
          <DialogDescription id="export-upsell-description" className="text-sm text-fg-secondary">
            {description}
          </DialogDescription>
        </DialogHeader>

        {/* Row cap callout when applicable */}
        {rowCapInfo && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-state-warning/40 bg-state-warning-bg px-3.5 py-2.5 text-xs text-fg-primary"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-state-warning mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-semibold">Preview cap active:</span> Free exports include the
              first <span className="font-mono font-semibold">{rowCapInfo.cappedCount}</span> of{' '}
              <span className="font-mono font-semibold">{rowCapInfo.totalCount}</span> rows.
            </div>
          </div>
        )}

        {/* Plan comparison cards sourced strictly from PLAN_CATALOG */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {/* Pro Plan */}
          <div className="flex flex-col justify-between rounded-xl border border-border-default bg-canvas p-4 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-fg-primary">{proPlan.name}</h3>
                <span className="font-mono text-sm font-bold text-primary-600">
                  R{proPlan.monthlyPriceZar}/mo
                </span>
              </div>
              <p className="text-xs text-fg-secondary">{proPlan.tagline}</p>
              <ul className="space-y-1.5 pt-2 text-xs text-fg-secondary">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>{proPlan.exportQuota} monthly workflow &amp; dossier exports</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>Unwatermarked statutory PDFs &amp; full tabular exports</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>Up to {proPlan.maxUsers} workspace seats</span>
                </li>
              </ul>
            </div>
            <Button
              type="button"
              onClick={() => handleUpgradeSelect('pro')}
              className="w-full min-h-[44px] font-semibold focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Sparkles className="h-4 w-4 mr-2 shrink-0" aria-hidden="true" />
              Upgrade to {proPlan.name} (R{proPlan.monthlyPriceZar}/mo)
              <ArrowRight className="h-4 w-4 ml-1.5 shrink-0" aria-hidden="true" />
            </Button>
          </div>

          {/* Team Plan */}
          <div className="flex flex-col justify-between rounded-xl border-2 border-primary-500/60 bg-canvas p-4 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-fg-primary">{teamPlan.name}</h3>
                  <span className="inline-flex items-center rounded-full bg-state-info-bg px-2 py-0.5 text-[11px] font-semibold text-state-info">
                    Popular
                  </span>
                </div>
                <span className="font-mono text-sm font-bold text-primary-600">
                  R{teamPlan.monthlyPriceZar}/mo
                </span>
              </div>
              <p className="text-xs text-fg-secondary">{teamPlan.tagline}</p>
              <ul className="space-y-1.5 pt-2 text-xs text-fg-secondary">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>{teamPlan.exportQuota} monthly workflow &amp; sealed dossier exports</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>Cryptographic seal verification &amp; audit trail</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success mt-0.5" aria-hidden="true" />
                  <span>Up to {teamPlan.maxUsers} workspace seats</span>
                </li>
              </ul>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => handleUpgradeSelect('team')}
              className="w-full min-h-[44px] font-semibold focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <ShieldCheck className="h-4 w-4 mr-2 shrink-0" aria-hidden="true" />
              Upgrade to {teamPlan.name} (R{teamPlan.monthlyPriceZar}/mo)
              <ArrowRight className="h-4 w-4 ml-1.5 shrink-0" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Optional single-parcel / objection-pack checkout action */}
        {onPurchaseSinglePack && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border-default bg-muted p-3.5">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-fg-primary">
                Need a single sealed parcel deliverable?
              </p>
              <p className="text-xs text-fg-secondary">
                One-time checkout for {tier1.shortLabel} or {tier2.shortLabel} — no recurring commitment.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                onPurchaseSinglePack();
              }}
              className="min-h-[44px] shrink-0 font-semibold focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <CreditCard className="h-4 w-4 mr-2 shrink-0" aria-hidden="true" />
              {singlePackLabel || `Buy Single Pack (${tier1.shortLabel} / ${tier2.shortLabel})`}
            </Button>
          </div>
        )}

        {/* Compliance framing respecting COCT_COMMERCIAL_CLEARANCE_APPROVED */}
        <p className="text-[11px] leading-relaxed text-fg-secondary">
          {COCT_COMMERCIAL_CLEARANCE_APPROVED
            ? 'Paid tiers include CapeWise workflow exports, cryptographic verification sealing, and statutory report formatting.'
            : 'Paid tiers cover CapeWise workflow tooling, statutory formatting, and cryptographic report sealing — not resale of public municipal datasets.'}
        </p>

        <DialogFooter className="gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="min-h-[44px] focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Not now
          </Button>
          {onContinuePreview && (
            <Button
              type="button"
              variant="outline"
              onClick={onContinuePreview}
              className="min-h-[44px] font-semibold focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-4 w-4 mr-2 shrink-0" aria-hidden="true" />
              {previewActionLabel || 'Download watermarked preview'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
