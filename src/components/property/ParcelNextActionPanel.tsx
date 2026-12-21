/**
 * ============================================================
 * FILE: src/components/property/ParcelNextActionPanel.tsx
 * PURPOSE:
 *   Renders the next-action and deal-linkage strip for a parcel
 *   inside the 9-field intelligence drawer. Connects a ParcelRecord
 *   to its related DealRecords (via tenant-scoped useDeals), shows
 *   stage-aware next steps, and provides Deal CTAs that persist
 *   through the 10-stage pipeline (lead → lost) via tenantId.
 *
 * RESPONSIBILITIES:
 *   - Filter deals linked to parcel by parcelId / erfNumber
 *   - Derive next action from current stage (DEAL_STAGE_LABELS)
 *   - Render related deal cards (stage badge, value, assignee, target date)
 *   - Provide "+ Deal" and "View Pipeline" actions
 *   - Show fallback create-deal prompt when no linkage exists
 *
 * ARCHITECTURE ROLE:
 *   Child of RightDetailDrawer's Property Identity region. Consumes
 *   useDeals (Firestore tenant-scoped) and domain DEAL_STAGE_LABELS;
 *   does not write directly — delegates persistence to AddDealDialog
 *   and useDeals.updateDealStage via parent.
 *
 * KEY ELEMENTS:
 *   - ParcelNextActionPanel (exported React.FC)
 *   - nextActionForStage helper (stage → string)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useDeals
 *   - @/types/domain (DealStage, DEAL_STAGE_LABELS)
 *   - @/components/ui/Button
 *   - lucide-react (Calendar, Users, ArrowRight, ExternalLink, Building2)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcel (ParcelRecord shape with id/erfNumber/address)
 *     onCreateDeal? callback to open AddDealDialog
 *   Output:
 *     Related deal cards, next-action text, CTA buttons
 *
 * CHANGE NOTES:
 *   - Extracted from RightDetailDrawer's inline erf/overlay block
 *     into a dedicated component so MAP→DETAIL→DEAL flow is testable
 *   - Stage → next action map mirrors DealsPage for consistency
 *
 * AI AGENT NOTES:
 *   - Keep stage strings canonical (domain DealStage) — no PascalCase
 *   - TenantId is written by useDeals.createDeal; this panel only reads
 *   - Use surface-* primary-* tokens only, valid shades 50-950
 * ============================================================
 */

import React, { useMemo } from 'react';
import { Link } from 'react-router';
import { Calendar, Users, ArrowRight, ExternalLink, Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { useDeals } from '@/hooks/useDeals';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import type { DealStage } from '@/types/domain';

interface ParcelNextActionPanelProps {
  parcel?: Record<string, unknown> & {
    id?: string;
    erfNumber?: string;
    address?: string;
  };
  onCreateDeal?: () => void;
  className?: string;
}

function nextActionForStage(stage: DealStage): string {
  const map: Record<DealStage, string> = {
    lead: 'Qualify & assign — confirm owner & mandate',
    qualified: 'Run site & zoning feasibility (DMS 2015)',
    site_analysis: 'Complete due diligence checklist & OSINT',
    due_diligence: 'Order valuation & GV2025 rates audit',
    valuation: 'Prepare offer terms & negotiation deck',
    negotiation: 'Issue LOI / offer and track acceptance',
    offer: 'Move to conveyancing — conditions precedent',
    under_contract: 'Lodge transfer & monitor registration',
    closed: 'Archive & hand over — no action',
    lost: 'Post-mortem & archive — no action',
  };
  return map[stage] ?? 'Update stage';
}

export const ParcelNextActionPanel: React.FC<ParcelNextActionPanelProps> = ({
  parcel,
  onCreateDeal,
  className,
}) => {
  const { deals } = useDeals();

  const relatedDeals = useMemo(() => {
    if (!parcel) return [];
    const erf = String(parcel.erfNumber ?? '');
    const pid = String(parcel.id ?? '');
    return deals
      .filter(
        (d) =>
          String(d.parcelId) === pid || String(d.parcelId) === erf || String(d.erfNumber) === erf
      )
      .slice(0, 3);
  }, [deals, parcel]);

  const nextAction = useMemo(() => {
    if (relatedDeals.length > 0) {
      const first = relatedDeals[0];
      const label = DEAL_STAGE_LABELS[first.stage as DealStage] ?? String(first.stage);
      return `Advance ${first.projectName} from ${label} → next stage`;
    }
    return 'Create deal to track acquisition · then run valuation & due diligence';
  }, [relatedDeals]);

  if (!parcel) {
    return (
      <div
        className={cn(
          'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900',
          className
        )}
      >
        <p className="text-sm text-surface-500">No parcel selected.</p>
      </div>
    );
  }

  return (
    <div className={cn('grid grid-cols-1 gap-2 sm:grid-cols-2', className)}>
      <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700 dark:bg-surface-800/40">
        <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-surface-500">
          <Users className="h-3 w-3" aria-hidden /> Ownership / Deal metadata
        </p>
        <p className="mt-1 text-sm font-semibold text-surface-900 dark:text-surface-50">
          {(parcel as unknown as { ownerName?: string }).ownerName ??
            'POPIA-restricted or not available'}
        </p>
        <p className="text-[11px] text-surface-500">
          {(parcel as unknown as { ownerType?: string }).ownerType ?? 'Individual/Entity'}
          {(parcel as unknown as { ownershipCategory?: string }).ownershipCategory
            ? ` · ${(parcel as unknown as { ownershipCategory: string }).ownershipCategory}`
            : ''}
        </p>
        {relatedDeals.length > 0 ? (
          <div className="mt-2 space-y-1">
            {relatedDeals.map((d) => (
              <Link
                key={d.id}
                to="/app/deals"
                className="flex items-center justify-between rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2 hover:bg-surface-100 dark:border-surface-700 dark:bg-surface-800/60"
              >
                <span className="min-w-0">
                  <span className="block truncate text-xs font-bold text-surface-900 dark:text-surface-100">
                    {d.projectName}
                  </span>
                  <span className="text-[11px] font-mono text-surface-500">
                    {DEAL_STAGE_LABELS[d.stage as DealStage] ?? String(d.stage)} · R{' '}
                    {(d.value || 0).toLocaleString()}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 text-[10px] text-surface-500">
                    <Users className="h-3 w-3" aria-hidden />
                    {(d.assignedTo ?? []).join(', ') || d.ownerUid} ·{' '}
                    <Calendar className="h-3 w-3" aria-hidden />
                    {d.expectedCloseDate ? String(d.expectedCloseDate) : 'no target'}
                  </span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-surface-400" aria-hidden />
              </Link>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-surface-500">No deals linked to this erf yet.</p>
        )}
      </div>

      <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700 dark:bg-surface-800/40 flex flex-col">
        <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-surface-500">
          <Calendar className="h-3 w-3" aria-hidden /> Next action
        </p>
        <p className="mt-1 text-xs font-semibold leading-relaxed text-surface-900 dark:text-surface-100">
          {nextAction}
        </p>
        {relatedDeals.length > 0 && (
          <p className="mt-1 text-[11px] text-surface-500">
            Next: {nextActionForStage(relatedDeals[0].stage as DealStage)}
          </p>
        )}
        <div className="mt-3 flex gap-2">
          <Button
            type="button"
            size="sm"
            onClick={onCreateDeal}
            className="h-8 flex-1 bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold min-h-[44px]"
          >
            + Deal <ArrowRight className="ml-1 h-3 w-3" aria-hidden />
          </Button>
          <Button asChild size="sm" variant="outline" className="h-8 w-full text-xs min-h-[44px]">
            <Link to="/app/deals" className="flex-1">
              Pipeline
            </Link>
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-surface-500">
          Deals: {relatedDeals.length} linked · tenant-scoped via{' '}
          <span className="font-mono">useDeals</span> (ownerUid + tenantId)
        </p>
      </div>

      <div className="sm:col-span-2 rounded-lg border border-primary-500/20 bg-primary-500/5 p-3 dark:bg-primary-500/10 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-primary-700 dark:text-primary-300">
          <Building2 className="h-3.5 w-3.5" aria-hidden /> CRM handoff
        </span>
        <span className="text-[11px] font-mono text-surface-600 dark:text-surface-400">
          MAP→SELECTION→TABLE→DETAIL→DEAL→EXPORT
        </span>
      </div>
    </div>
  );
};

export default ParcelNextActionPanel;
