/**
 * ============================================================
 * FILE: src/components/commercial/DossierTierComparisonTable.tsx
 * PURPOSE:
 *   Single-source-of-truth tier catalog, WD-STAT-01 POPIA warranty gate
 *   helper, and responsive side-by-side comparison component for Tier 1
 *   (R199 Official Property & Valuation Fact Pack) and Tier 2 (R450
 *   PermitWise Development Feasibility & Sealed Report), paired with the
 *   public redacted Sea Point SAMPLE PDF download link.
 *
 * RESPONSIBILITIES:
 *   - Export DOSSIER_TIERS catalog consumed by modals and drawer views
 *   - Export getPopiaWarrantyNotice() enforcing WD_STAT_01_NO_PI_CLEARED
 *   - Render interactive tier selector & accessible feature matrix
 *   - Expose static View Sample PDF (Sea Point Example) download link
 *   - Comply with src/index.css tokens (surface-*, primary-*, state-*, focus-ring)
 *     and avoid §N governance markers in user-facing copy
 *
 * ARCHITECTURE ROLE:
 *   Shared commercial presentation module rendered inside
 *   CommercialSnapshotCheckoutModal (variant="full") and PropertyTab
 *   inside RightDetailDrawer (variant="compact").
 * ============================================================
 */

import React from 'react';
import { Check, Minus, FileDown, Shield } from 'lucide-react';
import { WD_STAT_01_NO_PI_CLEARED } from '@/config/complianceFlags';
import { cn } from '@/lib/utils';
import { Table, TableHead } from '@/components/ui/Table';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY' | 'PROVINCIAL_FARM';

export interface DossierTierSpec {
  id: DossierProfile;
  title: string;
  shortLabel: string;
  scopeBadge: string;
  priceZar: number;
  statutoryBasis: string;
  summary: string;
}

export const DOSSIER_TIERS: Record<DossierProfile, DossierTierSpec> = {
  TIER_1_FACTUAL: {
    id: 'TIER_1_FACTUAL',
    title: 'Tier 1 — Official Property & Valuation Fact Pack',
    shortLabel: 'Tier 1 (R199)',
    scopeBadge: 'Cape Town Urban',
    priceZar: 199,
    statutoryBasis: 'Section 41 Factual Record Safe Harbor (Act 36 of 2002)',
    summary:
      'Verified parcel boundary extent, DMS 2015 zoning code, GV2025 summary, post-SAPOA indicative rates, and verification seal.',
  },
  TIER_2_FEASIBILITY: {
    id: 'TIER_2_FEASIBILITY',
    title: 'Tier 2 — PermitWise Development Feasibility & Sealed Report',
    shortLabel: 'Tier 2 (R450)',
    scopeBadge: 'Cape Town Urban',
    priceZar: 450,
    statutoryBasis: 'Full DMS Massing & Section 42 Departure Screening',
    summary:
      'Adds buildable floor-area envelope, environmental hazard screening, Section 42 departure delta analysis, hard-blocker checks, and verification seal.',
  },
  PROVINCIAL_FARM: {
    id: 'PROVINCIAL_FARM',
    title: 'Western Cape Provincial Farm Compliance Dossier',
    shortLabel: 'Provincial Farm (R399)',
    scopeBadge: 'Western Cape Rural',
    priceZar: 399,
    statutoryBasis: 'SALA Act 70 of 1970 & DWS WARMS (NWA Section 21) Screening',
    summary:
      'SG21 farm portion cadastre, fail-closed SALA Act 70 of 1970 trigger screening, DWS WARMS Section 21 water-use checklist, and CW-FARM verification seal.',
  },
};

export interface DossierFeatureRow {
  label: string;
  tier1: boolean | string;
  tier2: boolean | string;
  provincialFarm: boolean | string;
}

const COMPARISON_ROWS: DossierFeatureRow[] = [
  { label: 'One-time parcel price', tier1: 'R199', tier2: 'R450', provincialFarm: 'R399' },
  { label: 'Jurisdiction scope', tier1: 'CoCT Urban', tier2: 'CoCT Urban', provincialFarm: 'WC Rural' },
  { label: 'Cadastral extent & DMS zoning', tier1: true, tier2: true, provincialFarm: false },
  { label: 'GV2025 & post-SAPOA annual rates', tier1: true, tier2: true, provincialFarm: false },
  { label: 'Buildable envelope & Section 42 checks', tier1: false, tier2: true, provincialFarm: false },
  { label: 'SG21 farm cadastre & SALA Act 70 screening', tier1: false, tier2: false, provincialFarm: true },
  { label: 'DWS WARMS & NWA Section 21 checklist', tier1: false, tier2: false, provincialFarm: true },
  { label: 'Verification seal (/verify/:sealId)', tier1: true, tier2: true, provincialFarm: true },
];

export const SAMPLE_SEA_POINT_PDF_HREF = '/samples/capewise-sample-sea-point.pdf';

/**
 * Returns POPIA warranty boundary wording governed by WD_STAT_01_NO_PI_CLEARED.
 * Forbids unqualified "NO PI - POPIA Safe" / "Safe to Share with Banks" claims
 * until South African legal counsel completes WD-STAT-01 sign-off.
 */
export function getPopiaWarrantyNotice(
  cleared: boolean = WD_STAT_01_NO_PI_CLEARED
): string {
  if (cleared) {
    return 'POPIA Notice: Legal counsel clearance verified for non-personal property pack distribution.';
  }
  return 'POPIA Notice: Personal owner details are redacted in public previews. Unqualified bank-submission POPIA warranties remain gated pending legal counsel sign-off (WD-STAT-01).';
}

export interface DossierTierComparisonTableProps {
  selectedProfile?: DossierProfile;
  onSelectTier?: (profile: DossierProfile) => void;
  variant?: 'full' | 'compact';
  className?: string;
}

const renderCellValue = (value: boolean | string, tierLabel: string) => {
  if (typeof value === 'string') {
    return <span className="font-mono font-bold text-fg-primary">{value}</span>;
  }
  if (value) {
    return (
      <span className="inline-flex items-center gap-1 text-state-success font-medium">
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">Included in {tierLabel}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-fg-secondary">
      <Minus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Not included in {tierLabel}</span>
    </span>
  );
};

export const DossierTierComparisonTable: React.FC<DossierTierComparisonTableProps> = ({
  selectedProfile,
  onSelectTier,
  variant = 'full',
  className,
}) => {
  const tiers = [
    DOSSIER_TIERS.TIER_1_FACTUAL,
    DOSSIER_TIERS.TIER_2_FEASIBILITY,
    DOSSIER_TIERS.PROVINCIAL_FARM,
  ];
  const isCompact = variant === 'compact';

  return (
    <section
      aria-label="Dossier tiers and Sea Point sample preview"
      className={cn(
        'rounded-xl border border-border-default bg-muted space-y-3',
        isCompact ? 'p-3' : 'p-4',
        className
      )}
    >
      {/* Interactive Tier Selector Cards */}
      <div className={cn('grid gap-2', isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3')}>
        {tiers.map((tier) => {
          const isSelected = selectedProfile === tier.id;
          const isRural = tier.id === 'PROVINCIAL_FARM';
          const baseCardClass = cn(
            'w-full min-h-[44px] rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
            isSelected
              ? 'border-primary-500 bg-primary-500/10'
              : 'border-border-default bg-elevated hover:border-primary-500/60'
          );

          const inner = (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className={cn(
                    'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide mb-1',
                    isRural
                      ? 'bg-state-success/15 text-state-success border border-state-success/30'
                      : 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/30'
                  )}
                >
                  {tier.scopeBadge}
                </span>
                <p className="text-xs font-bold text-fg-primary">{tier.title}</p>
                <p className="text-[11px] text-fg-secondary mt-0.5">{tier.summary}</p>
                <p className="text-[10px] font-medium text-primary-700 dark:text-primary-300 mt-1">
                  {tier.statutoryBasis}
                </p>
              </div>
              <span className="shrink-0 text-sm font-mono font-bold text-primary-600 dark:text-primary-400">
                R{tier.priceZar}
              </span>
            </div>
          );

          if (onSelectTier) {
            return (
              <button
                key={tier.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectTier(tier.id)}
                className={cn(baseCardClass, 'cursor-pointer')}
              >
                {inner}
              </button>
            );
          }

          return (
            <div key={tier.id} className={baseCardClass}>
              {inner}
            </div>
          );
        })}
      </div>

      {/* Side-by-side Feature Comparison Matrix */}
      <Table
        caption="Dossier tier feature comparison"
        wrapperClassName="rounded-lg border border-border-default"
        className="w-full text-left border-collapse text-xs"
      >
        <thead>
          <tr className="bg-muted border-b border-border-default">
            <TableHead className="h-auto py-2 px-2.5 font-semibold text-fg-secondary">
              Included capability
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-fg-primary">
              Tier 1 (R199)
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-primary-600 dark:text-primary-400">
              Tier 2 (R450)
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-state-success">
              Provincial Farm (R399)
            </TableHead>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-default bg-elevated">
          {COMPARISON_ROWS.map((row) => (
            <tr key={row.label}>
              <TableHead scope="row" className="h-auto py-1.5 px-2.5 font-medium text-fg-secondary">
                {row.label}
              </TableHead>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.tier1, 'Tier 1')}
              </td>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.tier2, 'Tier 2')}
              </td>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.provincialFarm, 'Provincial Farm')}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>

      {/* Static Redacted Sample PDF Link + WD-STAT-01 Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <a
          href={SAMPLE_SEA_POINT_PDF_HREF}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary-500/40 bg-primary-500/10 px-3 py-2 text-xs font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <FileDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>View Sample PDF (Sea Point Example)</span>
        </a>
      </div>

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-fg-secondary">
        <Shield className="h-3.5 w-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
        <span>{getPopiaWarrantyNotice()}</span>
      </p>
    </section>
  );
};
