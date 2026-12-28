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
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { cn } from '@/lib/utils';
import { Table, TableHead } from '@/components/ui/Table';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface DossierTierSpec {
  id: DossierProfile;
  title: string;
  shortLabel: string;
  priceZar: number;
  statutoryBasis: string;
  summary: string;
}

export const DOSSIER_TIERS: Record<DossierProfile, DossierTierSpec> = {
  TIER_1_FACTUAL: {
    id: 'TIER_1_FACTUAL',
    title: 'Tier 1 — Official Property & Valuation Fact Pack',
    shortLabel: 'Tier 1 (R199)',
    priceZar: 199,
    statutoryBasis: 'Section 41 Factual Record Safe Harbor (Act 36 of 2002)',
    summary:
      'Verified parcel boundary extent, DMS 2015 zoning code, GV2025 summary, post-SAPOA indicative rates, and verification seal.',
  },
  TIER_2_FEASIBILITY: {
    id: 'TIER_2_FEASIBILITY',
    title: 'Tier 2 — PermitWise Development Feasibility & Sealed Report',
    shortLabel: 'Tier 2 (R450)',
    priceZar: 450,
    statutoryBasis: 'Full DMS Massing & Section 42 Departure Screening',
    summary:
      'Adds buildable floor-area envelope, environmental hazard screening, Section 42 departure delta analysis, hard-blocker checks, and verification seal.',
  },
};

export interface DossierFeatureRow {
  label: string;
  tier1: boolean | string;
  tier2: boolean | string;
}

const COMPARISON_ROWS: DossierFeatureRow[] = [
  { label: 'One-time parcel price', tier1: 'R199', tier2: 'R450' },
  { label: 'Cadastral extent & DMS zoning', tier1: true, tier2: true },
  { label: 'GV2025 & post-SAPOA annual rates', tier1: true, tier2: true },
  { label: 'Environmental hazard screening', tier1: false, tier2: true },
  { label: 'Buildable envelope & setbacks', tier1: false, tier2: true },
  { label: 'Section 42 departure & blockers', tier1: false, tier2: true },
  { label: 'Verification seal (/verify/:sealId)', tier1: true, tier2: true },
];

const NATIONAL_FALLBACK_COMPARISON_ROWS: DossierFeatureRow[] = [
  { label: 'One-time parcel price', tier1: 'R199', tier2: 'R450 (Pending)' },
  { label: 'National CSG/NSDI SG26 & parcel extent', tier1: true, tier2: true },
  { label: 'CoCT DMS zoning & GV2025 municipal rates', tier1: false, tier2: true },
  { label: 'Environmental hazard screening', tier1: false, tier2: true },
  { label: 'Buildable envelope & setbacks', tier1: false, tier2: true },
  { label: 'Section 42 departure & blockers', tier1: false, tier2: true },
  { label: 'Verification seal (/verify/:sealId)', tier1: true, tier2: true },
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
  /** Defaults to compile-time COCT_COMMERCIAL_CLEARANCE_APPROVED. When false, Tier 2 is disabled and Tier 1 displays CSG/NSDI national scope. */
  coctClearanceApproved?: boolean;
}

const renderCellValue = (value: boolean | string, tierLabel: string) => {
  if (typeof value === 'string') {
    return <span className="font-mono font-bold text-surface-900">{value}</span>;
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
    <span className="inline-flex items-center gap-1 text-surface-400">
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
  coctClearanceApproved = COCT_COMMERCIAL_CLEARANCE_APPROVED,
}) => {
  const tiers = [DOSSIER_TIERS.TIER_1_FACTUAL, DOSSIER_TIERS.TIER_2_FEASIBILITY];
  const isCompact = variant === 'compact';
  const rows = coctClearanceApproved ? COMPARISON_ROWS : NATIONAL_FALLBACK_COMPARISON_ROWS;

  return (
    <section
      aria-label="Dossier tiers and Sea Point sample preview"
      className={cn(
        'rounded-xl border border-surface-200 bg-surface-50 space-y-3',
        isCompact ? 'p-3' : 'p-4',
        className
      )}
    >
      {!coctClearanceApproved && (
        <div
          className="rounded-lg border border-state-warning/30 bg-state-warning-bg px-3 py-2 text-[11px] leading-relaxed text-state-warning"
          role="note"
        >
          <span className="font-semibold">National CSG / NSDI Tier 1 Scope:</span>{' '}
          Tier 1 factual snapshots currently draw exclusively from cleared Chief Surveyor-General (CSG) and National Spatial Data Infrastructure (NSDI) sources and user-supplied inputs. City of Cape Town zoning, municipal valuation/rates, heritage overlays, and Tier 2 feasibility dossiers remain paused pending written municipal commercial clearance.
        </div>
      )}

      {/* Interactive Tier Selector Cards */}
      <div className={cn('grid gap-2', isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
        {tiers.map((tier) => {
          const isTier2Blocked = !coctClearanceApproved && tier.id === 'TIER_2_FEASIBILITY';
          const isSelected = !isTier2Blocked && selectedProfile === tier.id;
          const displaySummary =
            !coctClearanceApproved && tier.id === 'TIER_1_FACTUAL'
              ? 'Cleared national CSG/NSDI SG26 parcel identity, boundary extent, EPSG:4326 centroid, provenance disclosure, and verification seal (excludes CoCT zoning, rates, and heritage).'
              : tier.summary;
          const displayStatutoryBasis =
            !coctClearanceApproved && tier.id === 'TIER_1_FACTUAL'
              ? 'Cleared National Cadastre (CSG / NSDI, Spatial Data Infrastructure Act 54 of 2003)'
              : tier.statutoryBasis;

          const baseCardClass = cn(
            'w-full min-h-[44px] rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
            isTier2Blocked
              ? 'border-surface-200 bg-surface-100/60 opacity-70 cursor-not-allowed'
              : isSelected
                ? 'border-primary-500 bg-primary-500/10'
                : 'border-surface-300 bg-surface-100 hover:border-primary-500/60'
          );

          const inner = (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-surface-900">{tier.title}</p>
                <p className="text-[11px] text-surface-600 mt-0.5">{displaySummary}</p>
                <p className="text-[10px] font-medium text-primary-700 dark:text-primary-300 mt-1">
                  {displayStatutoryBasis}
                </p>
                {isTier2Blocked && (
                  <p className="mt-1.5 inline-flex items-center rounded bg-state-warning-bg px-2 py-0.5 text-[10px] font-semibold text-state-warning">
                    Unavailable — Pending City of Cape Town commercial clearance
                  </p>
                )}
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
                disabled={isTier2Blocked}
                aria-disabled={isTier2Blocked ? 'true' : undefined}
                aria-pressed={isSelected}
                onClick={() => {
                  if (!isTier2Blocked) onSelectTier(tier.id);
                }}
                className={cn(baseCardClass, isTier2Blocked ? 'cursor-not-allowed' : 'cursor-pointer')}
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
        wrapperClassName="rounded-lg border border-surface-200"
        className="w-full text-left border-collapse text-xs"
      >
        <thead>
          <tr className="bg-surface-100 border-b border-surface-200">
            <TableHead className="h-auto py-2 px-2.5 font-semibold text-surface-700">
              Included capability
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-surface-900">
              Tier 1 (R199)
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-primary-600 dark:text-primary-400">
              Tier 2 (R450)
            </TableHead>
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-200 bg-surface-50">
          {rows.map((row) => (
            <tr key={row.label}>
              <TableHead scope="row" className="h-auto py-1.5 px-2.5 font-medium text-surface-700">
                {row.label}
              </TableHead>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.tier1, 'Tier 1')}
              </td>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.tier2, 'Tier 2')}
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

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-surface-600">
        <Shield className="h-3.5 w-3.5 shrink-0 mt-0.5 text-surface-500" aria-hidden="true" />
        <span>{getPopiaWarrantyNotice()}</span>
      </p>
    </section>
  );
};
