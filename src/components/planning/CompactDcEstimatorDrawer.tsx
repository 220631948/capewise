/**
 * ============================================================
 * FILE: src/components/planning/CompactDcEstimatorDrawer.tsx
 * PURPOSE:
 *   Reusable, zero-network-call collapsible City of Cape Town (CoCT)
 *   six-service Development Charges (DC) estimator drawer. Invokes
 *   DevelopmentChargesService.estimate client-side for public calculators
 *   (/second-dwelling and /rates) and hands off to the R450 Tier 2
 *   Feasibility Dossier checkout flow.
 *
 * RESPONSIBILITIES:
 *   - Run deterministic FY 2025/26 CoCT six-service DC calculations
 *     client-side with zero API calls
 *   - Accept optional initialZoning, initialLandUseCategory, erfNumber,
 *     suburb, and default unit/GLA props
 *   - Render interactive inputs for land-use category, baseline/proposed
 *     residential units, baseline/proposed commercial GLA (m²), and
 *     SSRU / affordable housing exemption toggle
 *   - Display all six COCT_DC_SERVICES line items, net payable excl. VAT,
 *     15% VAT, net payable incl. VAT, tariff effective date, financial
 *     year, and mandatory COCT_DC_TARIFF_META.disclaimer
 *   - Surface an optional R450 TIER_2_FEASIBILITY checkout CTA paired
 *     with getPopiaWarrantyNotice()
 *
 * ARCHITECTURE ROLE:
 *   Shared client-side DC estimator mounted inside
 *   SecondDwellingScreenerPanel (/second-dwelling) and
 *   RatesCalculatorPage (/rates).
 *
 * KEY ELEMENTS:
 *   - CompactDcEstimatorDrawer (exported React.FC)
 *   - CompactDcEstimatorDrawerProps (exported interface)
 *   - COMPACT_DC_LAND_USE_OPTIONS (exported constant)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/planning/DevelopmentChargesService
 *   - @/components/commercial/DossierTierComparisonTable
 *   - @/utils/formatters (formatZar)
 *   - @/types/planning (DcLandUseCategory)
 *
 * DATA FLOW:
 *   Input: optional zoning, land-use category, erfNumber, suburb, and
 *     baseline/proposed unit or GLA defaults
 *   Output: Instant client-side six-service DC breakdown + optional
 *     onOrderFeasibilityDossier callback
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created reusable compact client-side DC estimator
 *     drawer for /second-dwelling and /rates public calculators.
 *
 * AI AGENT NOTES:
 *   - Keep zero network calls and zero Radix/auth dependencies so public
 *     calculator chunks stay lean and pass qa:lazy-chunks.
 *   - Always render COCT_DC_TARIFF_META.disclaimer, financialYear, and
 *     tariffEffectiveDate whenever any DC rand figure is visible.
 *   - Always keep getPopiaWarrantyNotice() visible next to checkout CTAs.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Shield,
} from 'lucide-react';
import {
  COCT_DC_TARIFF_META,
  DevelopmentChargesService,
  inferDcLandUseFromZoning,
} from '@/services/planning/DevelopmentChargesService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { formatZar } from '@/utils/formatters';
import type { DcLandUseCategory } from '@/types/planning';

export const COMPACT_DC_LAND_USE_OPTIONS: ReadonlyArray<{
  value: DcLandUseCategory;
  label: string;
}> = [
  { value: 'single_residential', label: 'Single Residential (SR)' },
  { value: 'general_residential', label: 'General Residential / Flats (GR)' },
  { value: 'commercial_office', label: 'Commercial — Office' },
  { value: 'commercial_retail', label: 'Commercial — Retail' },
  { value: 'industrial', label: 'Industrial / Warehousing' },
  { value: 'mixed_use', label: 'Mixed-Use (Residential + GLA)' },
];

export interface CompactDcEstimatorDrawerProps {
  initialZoning?: string;
  initialLandUseCategory?: DcLandUseCategory;
  initialBaselineUnits?: number;
  initialProposedUnits?: number;
  initialBaselineGlaM2?: number;
  initialProposedGlaM2?: number;
  erfNumber?: string;
  suburb?: string;
  defaultExpanded?: boolean;
  heading?: string;
  subtitle?: string;
  onOrderFeasibilityDossier?: () => void;
}

function resolveInitialCategory(
  initialLandUseCategory?: DcLandUseCategory,
  initialZoning?: string
): DcLandUseCategory {
  if (initialLandUseCategory) return initialLandUseCategory;
  if (initialZoning && initialZoning.trim()) {
    return inferDcLandUseFromZoning(initialZoning);
  }
  return 'single_residential';
}

export const CompactDcEstimatorDrawer: React.FC<CompactDcEstimatorDrawerProps> = ({
  initialZoning,
  initialLandUseCategory,
  initialBaselineUnits = 1,
  initialProposedUnits = 2,
  initialBaselineGlaM2 = 0,
  initialProposedGlaM2 = 0,
  erfNumber,
  suburb,
  defaultExpanded = false,
  heading = 'Six-Service Development Charges Estimator',
  subtitle = 'Calculate indicative City of Cape Town bulk engineering contributions under MPBL Item 139 without signing in.',
  onOrderFeasibilityDossier,
}) => {
  const reactId = useId();
  const panelId = `compact-dc-panel-${reactId}`;
  const headingId = `compact-dc-heading-${reactId}`;

  const derivedCategory = resolveInitialCategory(initialLandUseCategory, initialZoning);

  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [landUseCategory, setLandUseCategory] = useState<DcLandUseCategory>(derivedCategory);
  const [hasUserSelectedCategory, setHasUserSelectedCategory] = useState<boolean>(false);
  const [baselineUnits, setBaselineUnits] = useState<number>(Math.max(0, Math.round(initialBaselineUnits)));
  const [proposedUnits, setProposedUnits] = useState<number>(Math.max(0, Math.round(initialProposedUnits)));
  const [baselineGlaM2, setBaselineGlaM2] = useState<number>(Math.max(0, Math.round(initialBaselineGlaM2)));
  const [proposedGlaM2, setProposedGlaM2] = useState<number>(Math.max(0, Math.round(initialProposedGlaM2)));
  const [ssruExemption, setSsruExemption] = useState<boolean>(false);

  // Keep inferred land-use category synced with parent zoning/category until the user overrides it.
  useEffect(() => {
    if (!hasUserSelectedCategory) {
      setLandUseCategory(derivedCategory);
    }
  }, [derivedCategory, hasUserSelectedCategory]);

  const estimate = useMemo(
    () =>
      DevelopmentChargesService.estimate({
        landUseCategory,
        baselineUnits,
        proposedUnits,
        baselineCommercialFloorAreaM2: baselineGlaM2,
        proposedCommercialFloorAreaM2: proposedGlaM2,
        ssruOrAffordableExemption: ssruExemption,
      }),
    [
      landUseCategory,
      baselineUnits,
      proposedUnits,
      baselineGlaM2,
      proposedGlaM2,
      ssruExemption,
    ]
  );

  const hasZeroDelta =
    estimate.netAdditionalUnits === 0 && estimate.netAdditionalCommercialFloorAreaM2 === 0;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();
  const cleanErf = erfNumber?.trim() || '';
  const cleanSuburb = suburb?.trim() || '';

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-border-default bg-elevated text-fg-primary overflow-hidden"
    >
      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/40 bg-primary-600/15 px-2.5 py-0.5 text-xs font-semibold text-primary-400">
              <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {COCT_DC_TARIFF_META.financialYear} · Effective {COCT_DC_TARIFF_META.tariffEffectiveDate}
            </span>
            {cleanErf && (
              <span className="inline-flex items-center rounded-md border border-border-control bg-muted px-2 py-0.5 text-xs font-mono text-fg-secondary">
                Erf {cleanErf}
                {cleanSuburb ? ` · ${cleanSuburb}` : ''}
              </span>
            )}
          </div>
          <h2 id={headingId} className="text-base sm:text-lg font-bold text-fg-primary">
            {heading}
          </h2>
          <p className="text-xs text-fg-secondary leading-relaxed max-w-2xl">{subtitle}</p>
        </div>

        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={panelId}
          onClick={() => setIsExpanded((prev) => !prev)}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          {isExpanded ? (
            <>
              Hide DC Estimator
              <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
            </>
          ) : (
            <>
              Open DC Estimator
              <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            </>
          )}
        </button>
      </div>

      {isExpanded && (
        <div
          id={panelId}
          className="border-t border-border-default p-4 sm:p-5 space-y-5 bg-muted/20"
        >
          {/* Interactive Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label
                htmlFor={`${reactId}-land-use`}
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Land-Use Category
              </label>
              <select
                id={`${reactId}-land-use`}
                value={landUseCategory}
                onChange={(e) => {
                  setHasUserSelectedCategory(true);
                  setLandUseCategory(e.target.value as DcLandUseCategory);
                }}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {COMPACT_DC_LAND_USE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={`${reactId}-baseline-units`}
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Existing Baseline Units
              </label>
              <input
                id={`${reactId}-baseline-units`}
                type="number"
                min={0}
                max={50000}
                value={baselineUnits}
                onChange={(e) => setBaselineUnits(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div>
              <label
                htmlFor={`${reactId}-proposed-units`}
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Proposed Total Units
              </label>
              <input
                id={`${reactId}-proposed-units`}
                type="number"
                min={0}
                max={50000}
                value={proposedUnits}
                onChange={(e) => setProposedUnits(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div>
              <label
                htmlFor={`${reactId}-baseline-gla`}
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Existing Commercial GLA (m²)
              </label>
              <input
                id={`${reactId}-baseline-gla`}
                type="number"
                min={0}
                max={500000}
                value={baselineGlaM2}
                onChange={(e) => setBaselineGlaM2(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div>
              <label
                htmlFor={`${reactId}-proposed-gla`}
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Proposed Commercial GLA (m²)
              </label>
              <input
                id={`${reactId}-proposed-gla`}
                type="number"
                min={0}
                max={500000}
                value={proposedGlaM2}
                onChange={(e) => setProposedGlaM2(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="flex items-end">
              <label
                htmlFor={`${reactId}-ssru-exemption`}
                className="flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary cursor-pointer w-full"
              >
                <input
                  id={`${reactId}-ssru-exemption`}
                  type="checkbox"
                  checked={ssruExemption}
                  onChange={(e) => setSsruExemption(e.target.checked)}
                  className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="font-medium leading-tight">
                  SSRU / Affordable Housing Exemption
                </span>
              </label>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-border-default bg-elevated p-3.5 space-y-1">
              <span className="block text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                Net Payable (Excl. VAT)
              </span>
              <span className="block text-xl font-extrabold font-mono text-fg-primary">
                {formatZar(estimate.netPayableZar)}
              </span>
              <span className="block text-xs text-fg-secondary">
                {estimate.exemptionDiscountZar > 0
                  ? `SSRU savings: -${formatZar(estimate.exemptionDiscountZar)}`
                  : `Gross: ${formatZar(estimate.grossTotalZar)}`}
              </span>
            </div>

            <div className="rounded-lg border border-border-default bg-elevated p-3.5 space-y-1">
              <span className="block text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                Estimated VAT ({estimate.vatRatePct}%)
              </span>
              <span className="block text-xl font-extrabold font-mono text-fg-primary">
                {formatZar(estimate.estimatedVatZar)}
              </span>
              <span className="block text-xs text-fg-secondary">
                {estimate.financialYear} · Effective {estimate.tariffEffectiveDate}
              </span>
            </div>

            <div className="rounded-lg border border-primary-500/40 bg-elevated p-3.5 space-y-1">
              <span className="block text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                Net Payable (Incl. {estimate.vatRatePct}% VAT)
              </span>
              <span className="block text-xl font-extrabold font-mono text-primary-400">
                {formatZar(estimate.netPayableInclVatZar)}
              </span>
              <span className="block text-xs text-fg-secondary">
                Net delta: +{estimate.netAdditionalUnits} unit
                {estimate.netAdditionalUnits === 1 ? '' : 's'}
                {estimate.netAdditionalCommercialFloorAreaM2 > 0
                  ? ` · +${estimate.netAdditionalCommercialFloorAreaM2.toLocaleString('en-ZA')} m² GLA`
                  : ''}
              </span>
            </div>
          </div>

          {hasZeroDelta && (
            <div
              role="status"
              className="p-3 rounded-lg border border-state-info-border bg-state-info-bg text-state-info text-xs flex items-start gap-2"
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Proposed units and commercial GLA do not exceed baseline demand, so estimated
                Development Charges are R 0.
              </span>
            </div>
          )}

          {estimate.exemptionReason && (
            <div
              role="status"
              className="p-3 rounded-lg border border-state-success-border bg-state-success-bg text-state-success text-xs flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{estimate.exemptionReason}</span>
            </div>
          )}

          {/* Itemized Six-Service Breakdown Table */}
          <div className="rounded-xl border border-border-default bg-elevated overflow-hidden">
            <div className="px-4 py-2.5 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Six-Service Breakdown ({estimate.financialYear})
              </h3>
              <span className="text-xs font-mono text-fg-secondary">
                Tariff {estimate.tariffScheduleVersion} · Effective {estimate.tariffEffectiveDate}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table
                aria-label="Itemized six-service City of Cape Town Development Charges estimate"
                className="w-full text-left border-collapse text-xs"
              >
                <thead>
                  <tr className="border-b border-border-default bg-muted text-fg-secondary">
                    <th scope="col" className="px-3.5 py-2 font-semibold">
                      Engineering Service
                    </th>
                    <th scope="col" className="px-3.5 py-2 font-semibold text-right">
                      Unit Rate
                    </th>
                    <th scope="col" className="px-3.5 py-2 font-semibold text-right">
                      Exemption
                    </th>
                    <th scope="col" className="px-3.5 py-2 font-semibold text-right">
                      Net Charge (Excl. VAT)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {estimate.items.map((item) => (
                    <tr key={item.serviceId} className="hover:bg-muted/40">
                      <td className="px-3.5 py-2 font-medium text-fg-primary">
                        {item.serviceLabel}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono text-fg-secondary">
                        {formatZar(item.unitRateZar)}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono text-state-success">
                        {item.exemptionDiscountZar > 0
                          ? `-${formatZar(item.exemptionDiscountZar)}`
                          : 'R 0'}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono font-semibold text-fg-primary">
                        {formatZar(item.netChargeZar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border-default bg-muted font-semibold">
                    <td colSpan={2} className="px-3.5 py-2.5 text-fg-primary">
                      Net Payable (Excl. VAT) · + {estimate.vatRatePct}% VAT ({formatZar(estimate.estimatedVatZar)})
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-state-success">
                      {estimate.exemptionDiscountZar > 0
                        ? `-${formatZar(estimate.exemptionDiscountZar)}`
                        : 'R 0'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-primary-400">
                      {formatZar(estimate.netPayableInclVatZar)} incl. VAT
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Mandatory MPBL Item 139 Disclaimer */}
          <div
            role="note"
            aria-label="MPBL Item 139 Advisory Disclaimer"
            className="p-3.5 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {estimate.statutoryReference} ({estimate.financialYear}, effective{' '}
                {estimate.tariffEffectiveDate})
              </span>
            </div>
            <p className="leading-relaxed">{estimate.disclaimer}</p>
          </div>

          {/* Optional R450 TIER_2_FEASIBILITY Conversion CTA + POPIA Notice */}
          {onOrderFeasibilityDossier && (
            <div className="rounded-xl border border-primary-500/40 bg-elevated p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-fg-primary">
                    Need a sealed parcel feasibility dossier{cleanErf ? ` for Erf ${cleanErf}` : ''}?
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {tier2.title} — R{tier2.priceZar} one-time pack with buildable envelope,
                    environmental hazard screening, and verification seal.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOrderFeasibilityDossier}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 px-4 py-2 text-xs font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Order R{tier2.priceZar} Feasibility Dossier
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              </div>
              <p className="flex items-start gap-2 text-xs text-fg-secondary border-t border-border-default pt-2.5">
                <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{popiaNotice}</span>
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default CompactDcEstimatorDrawer;
