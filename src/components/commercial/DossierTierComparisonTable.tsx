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
import { FACTUAL_RECORD_STATUTORY_BASIS } from '@/services/dossierStatutoryConstants';
import { cn } from '@/lib/utils';
import { Table, TableHead } from '@/components/ui/Table';

export type DossierProfile =
  | 'TIER_1_FACTUAL'
  | 'TIER_2_FEASIBILITY'
  | 'TIER_3_LIQUOR_SITING'
  | 'EPC_COMPLIANCE_PACK';
export type DossierPrivacyMode = 'no_pi' | 'standard';

export const DEFAULT_DOSSIER_PRIVACY_MODE: DossierPrivacyMode = 'no_pi';

export const DOSSIER_PRIVACY_MODES: Record<
  DossierPrivacyMode,
  { id: DossierPrivacyMode; label: string; shortLabel: string; description: string }
> = {
  no_pi: {
    id: 'no_pi',
    label: 'NO PI (Redacted)',
    shortLabel: 'NO PI (Redacted)',
    description: 'Redacts personal owner identifiers for external review and client distribution.',
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    shortLabel: 'Standard',
    description: 'Includes full municipal and public record attributes where available.',
  },
};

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
    statutoryBasis: FACTUAL_RECORD_STATUTORY_BASIS,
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
  TIER_3_LIQUOR_SITING: {
    id: 'TIER_3_LIQUOR_SITING',
    title: 'WCLA Liquor Licensing Public-Interest Siting Dossier',
    shortLabel: 'WCLA Liquor (R550)',
    priceZar: 550,
    statutoryBasis: 'WCLA Act 4 of 2008 (Sections 34, 36 & 59) & CoCT 2013 Liquor By-law',
    summary:
      'DMS 2015 liquor zoning rights, CoCT 2013 trading-hours category & Section 6 triggers, 500m sensitive-site proximity table, ward-notice metadata, and verification seal.',
  },
  EPC_COMPLIANCE_PACK: {
    id: 'EPC_COMPLIANCE_PACK',
    title: 'EPC Certificate-Readiness & SANS 10400-XA Pack',
    shortLabel: 'EPC Pack (R399)',
    priceZar: 399,
    statutoryBasis: 'DMRE GN 700 (2020), SANS 1544 Zone 4 & SANS 10400-XA',
    summary:
      'DMRE mandatory EPC threshold determination, indicative SANS 1544 Zone 4 A–G band, rooftop solar offset, EDGE 20% readiness, and verification seal.',
  },
};

export interface DossierFeatureRow {
  label: string;
  tier1: boolean | string;
  tier2: boolean | string;
  tier3: boolean | string;
  epcPack: boolean | string;
}

const COMPARISON_ROWS: DossierFeatureRow[] = [
  { label: 'One-time parcel price', tier1: 'R199', tier2: 'R450', tier3: 'R550', epcPack: 'R399' },
  { label: 'Cadastral extent & DMS zoning', tier1: true, tier2: true, tier3: true, epcPack: true },
  { label: 'GV2025 & post-SAPOA annual rates', tier1: true, tier2: true, tier3: false, epcPack: false },
  { label: 'Environmental hazard screening', tier1: false, tier2: true, tier3: false, epcPack: false },
  { label: 'Buildable envelope & setbacks', tier1: false, tier2: true, tier3: false, epcPack: false },
  { label: 'Section 42 departure & blockers', tier1: false, tier2: true, tier3: false, epcPack: false },
  { label: 'DMRE GN 700 EPC, SANS 1544 & EDGE 20%', tier1: false, tier2: false, tier3: false, epcPack: true },
  { label: 'WCLA Act 4 of 2008 zoning & trading hours', tier1: false, tier2: false, tier3: true, epcPack: false },
  { label: '500m sensitive-site & ward notice', tier1: false, tier2: false, tier3: true, epcPack: false },
  { label: 'Verification seal (/verify/:sealId)', tier1: true, tier2: true, tier3: true, epcPack: true },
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

export interface DossierPrivacyModeSelectorProps {
  value: DossierPrivacyMode;
  onChange?: (mode: DossierPrivacyMode) => void;
  compact?: boolean;
  className?: string;
}

export const DossierPrivacyModeSelector: React.FC<DossierPrivacyModeSelectorProps> = ({
  value,
  onChange,
  compact = false,
  className,
}) => {
  const modes = [DOSSIER_PRIVACY_MODES.no_pi, DOSSIER_PRIVACY_MODES.standard];
  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-fg-primary">POPIA Export Privacy Mode</span>
        <span className="text-[11px] font-medium text-primary-700 dark:text-primary-300">
          {DOSSIER_PRIVACY_MODES[value].shortLabel}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label="Dossier POPIA privacy mode"
        className={cn('grid gap-2', compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}
      >
        {modes.map((mode) => {
          const isSelected = value === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onChange?.(mode.id)}
              className={cn(
                'w-full min-h-[44px] rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                isSelected
                  ? 'border-primary-500 bg-primary-500/10'
                  : 'border-border-control bg-elevated hover:border-primary-500/60'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-fg-primary">{mode.label}</span>
                {mode.id === DEFAULT_DOSSIER_PRIVACY_MODE && (
                  <span className="text-[10px] font-semibold text-primary-700 dark:text-primary-300">
                    Default
                  </span>
                )}
              </div>
              <p className="text-[11px] text-fg-secondary mt-0.5 leading-snug">{mode.description}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export interface DossierTierComparisonTableProps {
  selectedProfile?: DossierProfile;
  onSelectTier?: (profile: DossierProfile) => void;
  privacyMode?: DossierPrivacyMode;
  onSelectPrivacyMode?: (mode: DossierPrivacyMode) => void;
  variant?: 'full' | 'compact';
  /** Prior Tier 1 paid credit in ZAR (display-only; server re-verifies on checkout). */
  upgradeCreditZar?: number;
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
  privacyMode = DEFAULT_DOSSIER_PRIVACY_MODE,
  onSelectPrivacyMode,
  variant = 'full',
  upgradeCreditZar = 0,
  className,
}) => {
  const tiers = [
    DOSSIER_TIERS.TIER_1_FACTUAL,
    DOSSIER_TIERS.TIER_2_FEASIBILITY,
    DOSSIER_TIERS.EPC_COMPLIANCE_PACK,
    DOSSIER_TIERS.TIER_3_LIQUOR_SITING,
  ];
  const isCompact = variant === 'compact';
  const effectiveCredit = upgradeCreditZar > 0 ? Math.min(DOSSIER_TIERS.TIER_1_FACTUAL.priceZar, upgradeCreditZar) : 0;
  const tier2DisplayPrice = Math.max(0, DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar - effectiveCredit);
  const [internalPrivacyMode, setInternalPrivacyMode] = React.useState<DossierPrivacyMode>(privacyMode);

  React.useEffect(() => {
    setInternalPrivacyMode(privacyMode);
  }, [privacyMode]);

  const effectivePrivacyMode = onSelectPrivacyMode ? privacyMode : internalPrivacyMode;
  const handlePrivacyModeChange = (mode: DossierPrivacyMode) => {
    if (onSelectPrivacyMode) {
      onSelectPrivacyMode(mode);
    } else {
      setInternalPrivacyMode(mode);
    }
  };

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
      <div className={cn('grid gap-2', isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
        {tiers.map((tier) => {
          const isSelected = selectedProfile === tier.id;
          const baseCardClass = cn(
            'w-full min-h-[44px] rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
            isSelected
              ? 'border-primary-500 bg-primary-500/10'
              : 'border-border-default bg-elevated hover:border-primary-500/60'
          );

          const isUpgradeTier = tier.id === 'TIER_2_FEASIBILITY' && effectiveCredit > 0;
          const inner = (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-fg-primary">{tier.title}</p>
                <p className="text-[11px] text-fg-secondary mt-0.5">{tier.summary}</p>
                <p className="text-[10px] font-medium text-primary-700 dark:text-primary-300 mt-1">
                  {tier.statutoryBasis}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {isUpgradeTier ? (
                  <>
                    <span className="block text-[11px] font-mono text-fg-secondary line-through">
                      R{tier.priceZar}
                    </span>
                    <span className="block text-sm font-mono font-bold text-state-success">
                      R{tier2DisplayPrice}
                    </span>
                  </>
                ) : (
                  <span className="text-sm font-mono font-bold text-primary-600 dark:text-primary-400">
                    R{tier.priceZar}
                  </span>
                )}
              </div>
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
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-primary-700 dark:text-primary-300">
              EPC Pack (R399)
            </TableHead>
            <TableHead className="h-auto py-2 px-2.5 text-center font-bold text-primary-700 dark:text-primary-300">
              WCLA Liquor (R550)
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
                {renderCellValue(row.epcPack, 'EPC Pack')}
              </td>
              <td className="py-1.5 px-2.5 text-center">
                {renderCellValue(row.tier3, 'WCLA Liquor')}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>

      {/* POPIA Privacy Mode Selector (NO PI Redacted default) */}
      <DossierPrivacyModeSelector
        value={effectivePrivacyMode}
        onChange={handlePrivacyModeChange}
        compact={isCompact}
      />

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
