/**
 * ============================================================
 * FILE: src/components/planning/BulkServicesDcEstimator.tsx
 * PURPOSE:
 *   Interactive City of Cape Town (CoCT) Bulk Services Development
 *   Charges (DC) estimator and itemized six-service breakdown panel.
 *   Calls POST /api/planning/simulate-infrastructure to compute
 *   rand-value Development Charges alongside physical utility demand.
 *
 * RESPONSIBILITIES:
 *   - Present parcel suburb, ERF, and zoning context with fail-closed
 *     land-use category resolution for unmapped zones
 *   - Capture baseline vs proposed residential units, commercial
 *     GLA (m2), land-use category, and SSRU / affordable housing
 *     relief eligibility disclosure toggle
 *   - Invoke POST /api/planning/simulate-infrastructure with auth
 *     retry and AbortController cancellation
 *   - Render itemized six-service CoCT DC charges, expired-schedule
 *     gating, non-zeroing exemption disclosures, physical utility
 *     demand metrics, and verified CoCT DC Policy 41358 advisory notice
 *
 * ARCHITECTURE ROLE:
 *   - Lazy-loaded inside ParcelDetailPage.tsx ('bulk_services_dc' tab)
 *   - Exports DevelopmentChargesBreakdownPanel for reuse in
 *     PlanningPage.tsx Studio 3
 *
 * KEY ELEMENTS:
 *   - BulkServicesDcEstimator (default & named export)
 *   - DevelopmentChargesBreakdownPanel (named export)
 *   - DC_LAND_USE_OPTIONS
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/formatters (formatZar)
 *   - @/services/planning/DevelopmentChargesService (inferDcLandUseFromZoning)
 *   - @/services/planning/InfrastructureDemandService (CAPE_TOWN_METRO_BASELINE_LABEL)
 *   - @/types/planning (DcLandUseCategory, DevelopmentChargesEstimate, InfrastructureScenarioResult)
 *   - @/components/ui/Button, @/components/ui/Badge, lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     Parcel context props (erfNumber, suburb, allotmentArea, zoning, areaSqm)
 *   Output:
 *     POST /api/planning/simulate-infrastructure request & rendered DC estimate
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for parcel-level CoCT Development
 *     Charges estimator and Planning Studio 3 DC breakdown.
 *   - 2026-12-29: Added fail-closed unmapped-zoning prompt, expired
 *     tariff schedule gating, non-zeroing SSRU eligibility disclosure,
 *     and verified SPLUMA s49 / MPBL s66 & s100(2)(b) / Policy 41358 notice.
 *
 * AI AGENT NOTES:
 *   - Uses only semantic design tokens from src/index.css.
 *   - Displays verified CoCT DC Policy 41358 advisory disclaimer and
 *     tariff validity metadata on all estimates.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Droplets,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { formatZar } from '@/utils/formatters';
import { inferDcLandUseFromZoning } from '@/services/planning/DevelopmentChargesService';
import { CAPE_TOWN_METRO_BASELINE_LABEL } from '@/services/planning/InfrastructureDemandService';
import type {
  DcLandUseCategory,
  DevelopmentChargesEstimate,
  InfrastructureScenarioResult,
} from '@/types/planning';

export const DC_LAND_USE_OPTIONS: ReadonlyArray<{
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

export interface DevelopmentChargesBreakdownPanelProps {
  estimate: DevelopmentChargesEstimate;
  suburbLabel?: string;
}

export const DevelopmentChargesBreakdownPanel: React.FC<DevelopmentChargesBreakdownPanelProps> = ({
  estimate,
  suburbLabel,
}) => {
  const isUnmappedZoning = estimate.status === 'unmapped_zoning';
  const isExpiredSchedule = estimate.scheduleStatus === 'expired';
  const hasZeroDelta =
    estimate.netAdditionalUnits === 0 && estimate.netAdditionalCommercialFloorAreaM2 === 0;

  if (isUnmappedZoning) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1.5"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Unmapped Zoning — Land-Use Category Required</span>
          </div>
          <p className="leading-relaxed">
            {estimate.unmappedZoningReason ||
              'This parcel zoning is not mapped to a standard Development Charges land-use category. Choose a supported land-use category or consult a City of Cape Town municipal civil engineer.'}
          </p>
        </div>

        <div
          role="note"
          aria-label="Development Charges Statutory Advisory Disclaimer"
          className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{estimate.statutoryReference} — Advisory Notice</span>
          </div>
          <p className="leading-relaxed">{estimate.disclaimer}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Expired Tariff Schedule Gate Banner */}
      {isExpiredSchedule && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-error-border bg-state-error-bg text-state-error text-xs space-y-1"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Expired Tariff Schedule ({estimate.financialYear} · Expired {estimate.tariffExpiryDate})
            </span>
          </div>
          <p className="leading-relaxed">
            {estimate.tariffExpiredNotice ||
              `The loaded ${estimate.financialYear} flat schedule expired on ${estimate.tariffExpiryDate}. Authoritative FY 2026/27 payable totals are withheld until verified CoCT DC Policy 41358 unit-cost tables are loaded.`}
          </p>
        </div>
      )}

      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Net Payable DC (Excl. VAT)
          </span>
          <div className="text-xl font-bold text-fg-primary font-mono mt-1">
            {isExpiredSchedule ? 'Withheld' : formatZar(estimate.netPayableZar)}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            {isExpiredSchedule
              ? `Expired ${estimate.financialYear} schedule`
              : suburbLabel || CAPE_TOWN_METRO_BASELINE_LABEL}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Est. Total (Incl. {estimate.vatRatePct}% VAT)
          </span>
          <div className="text-xl font-bold text-primary-600 font-mono mt-1">
            {isExpiredSchedule ? 'Withheld' : formatZar(estimate.netPayableInclVatZar)}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            {isExpiredSchedule
              ? 'Awaiting FY 2026/27 Policy 41358'
              : `VAT: ${formatZar(estimate.estimatedVatZar)}`}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            {isExpiredSchedule ? 'Historical Gross Ref. (Excl. VAT)' : 'Gross DC & Relief Status'}
          </span>
          <div className="text-xl font-bold text-fg-primary font-mono mt-1">
            {formatZar(estimate.grossTotalZar)}
          </div>
          <span
            className={`text-xs mt-1 block ${
              estimate.exemptionVerificationRequired ? 'text-state-warning' : 'text-fg-secondary'
            }`}
          >
            {estimate.exemptionVerificationRequired
              ? 'CoCT eligibility verification required'
              : isExpiredSchedule
              ? `${estimate.financialYear} reference only`
              : 'No exemption applied'}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Tariff Schedule Validity
          </span>
          <div
            className={`text-xl font-bold font-mono mt-1 ${
              isExpiredSchedule ? 'text-state-error' : 'text-fg-primary'
            }`}
          >
            {isExpiredSchedule ? 'Expired' : estimate.tariffEffectiveDate}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            {estimate.financialYear} ({estimate.tariffScheduleVersion}) · {estimate.tariffEffectiveDate} to{' '}
            {estimate.tariffExpiryDate}
          </span>
        </div>
      </div>

      {/* Zero-delta or SSRU Eligibility Disclosure Notice */}
      {hasZeroDelta && (
        <div
          role="status"
          className="p-3 rounded-lg border border-state-info-border bg-state-info-bg text-state-info text-xs flex items-start gap-2"
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Proposed residential units and commercial floor area do not exceed the existing baseline.
            Net additional bulk service demand is zero, so estimated Development Charges are R 0.
          </span>
        </div>
      )}

      {estimate.exemptionVerificationRequired && estimate.exemptionReason && (
        <div
          role="status"
          className="p-3 rounded-lg border border-state-info-border bg-state-info-bg text-state-info text-xs flex items-start gap-2"
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{estimate.exemptionReason}</span>
        </div>
      )}

      {/* Six-Service Itemized Breakdown Table */}
      <div className="rounded-xl border border-border-default bg-elevated overflow-hidden">
        <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-fg-primary">
              {isExpiredSchedule
                ? `Historical ${estimate.financialYear} Six-Service Reference Breakdown (Expired)`
                : 'Itemized Six-Service Development Charges'}
            </h3>
            <p className="text-xs text-fg-secondary">
              Net delta: +{estimate.netAdditionalUnits} residential units
              {estimate.netAdditionalCommercialFloorAreaM2 > 0
                ? ` · +${estimate.netAdditionalCommercialFloorAreaM2.toLocaleString()} m² GLA`
                : ''}
            </p>
          </div>
          <Badge variant="secondary" className="text-xs font-mono">
            {isExpiredSchedule
              ? `Expired ${estimate.tariffExpiryDate} · ${estimate.financialYear}`
              : `${estimate.financialYear} · Effective ${estimate.tariffEffectiveDate}`}
          </Badge>
        </div>

        <div className="overflow-x-auto">
          <table
            aria-label="Itemized six-service City of Cape Town Development Charges"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary">
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Engineering Service
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Demand Driver
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Unit Rate (Excl. VAT)
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Gross Charge
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Exemption
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  {isExpiredSchedule ? 'Ref. Total (Expired)' : 'Net Charge'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {estimate.items.map((item) => (
                <tr key={item.serviceId} className="hover:bg-muted/50">
                  <td className="px-4 py-2.5 font-medium text-fg-primary">
                    {item.serviceLabel}
                  </td>
                  <td className="px-4 py-2.5 text-fg-secondary">
                    {item.demandDriver}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-fg-secondary">
                    {formatZar(item.unitRateZar)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-fg-primary">
                    {formatZar(item.grossChargeZar)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-fg-secondary">
                    {estimate.exemptionVerificationRequired
                      ? 'Pending CoCT'
                      : item.exemptionDiscountZar > 0
                      ? `-${formatZar(item.exemptionDiscountZar)}`
                      : 'R 0'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold text-fg-primary">
                    {formatZar(item.netChargeZar)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border-default bg-muted font-semibold">
                <td colSpan={3} className="px-4 py-3 text-fg-primary">
                  {isExpiredSchedule
                    ? `Historical ${estimate.financialYear} Reference Total (Excl. VAT — Not Payable)`
                    : 'Total Estimated Development Charges (Excl. VAT)'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-fg-primary">
                  {formatZar(estimate.grossTotalZar)}
                </td>
                <td className="px-4 py-3 text-right font-mono text-fg-secondary">
                  {estimate.exemptionVerificationRequired
                    ? 'Pending CoCT'
                    : estimate.exemptionDiscountZar > 0
                    ? `-${formatZar(estimate.exemptionDiscountZar)}`
                    : 'R 0'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-primary-600">
                  {isExpiredSchedule ? 'Withheld' : formatZar(estimate.netPayableZar)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* CoCT DC Policy 41358 Statutory Advisory Disclaimer */}
      <div
        role="note"
        aria-label="Development Charges Statutory Advisory Disclaimer"
        className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1"
      >
        <div className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{estimate.statutoryReference} — Advisory Notice</span>
        </div>
        <p className="leading-relaxed">{estimate.disclaimer}</p>
      </div>
    </div>
  );
};

export interface ParcelDcContext {
  erfNumber?: string;
  suburb?: string;
  allotmentArea?: string;
  zoning?: string;
  areaSqm?: number;
}

export interface BulkServicesDcEstimatorProps {
  parcel?: ParcelDcContext | null;
}

export const BulkServicesDcEstimator: React.FC<BulkServicesDcEstimatorProps> = ({ parcel }) => {
  const resolvedSuburb =
    parcel?.suburb?.trim() ||
    parcel?.allotmentArea?.trim() ||
    CAPE_TOWN_METRO_BASELINE_LABEL;
  const inferredCategory = inferDcLandUseFromZoning(parcel?.zoning);

  const [landUseCategory, setLandUseCategory] = useState<DcLandUseCategory | ''>(inferredCategory ?? '');
  const [baselineUnits, setBaselineUnits] = useState<number>(1);
  const [proposedUnits, setProposedUnits] = useState<number>(4);
  const [baselineGlaM2, setBaselineGlaM2] = useState<number>(0);
  const [proposedGlaM2, setProposedGlaM2] = useState<number>(0);
  const [ssruExemption, setSsruExemption] = useState<boolean>(false);

  const [result, setResult] = useState<InfrastructureScenarioResult | null>(null);
  const [isCalculating, setIsCalculating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setLandUseCategory(inferDcLandUseFromZoning(parcel?.zoning) ?? '');
  }, [parcel?.zoning]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runCalculation = async (e?: React.SyntheticEvent) => {
    if (e) e.preventDefault();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsCalculating(true);
    setError(null);

    try {
      const scenarioLabel = parcel?.erfNumber
        ? `Erf ${parcel.erfNumber} Bulk Services DC Estimate`
        : `Parcel Bulk Services DC Estimate (${resolvedSuburb})`;

      const response = await fetchWithAuthRetry('/api/planning/simulate-infrastructure', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          scenarioName: scenarioLabel,
          targetSuburbOrDistrict: resolvedSuburb,
          ...(landUseCategory ? { landUseCategory } : {}),
          ...(parcel?.zoning ? { zoning: parcel.zoning } : {}),
          baselineUnits: Math.max(0, Math.round(Number(baselineUnits) || 0)),
          projectedNewUnits: Math.max(0, Math.round(Number(proposedUnits) || 0)),
          baselineCommercialFloorAreaM2: Math.max(0, Math.round(Number(baselineGlaM2) || 0)),
          commercialFloorAreaM2: Math.max(0, Math.round(Number(proposedGlaM2) || 0)),
          ssruOrAffordableExemption: ssruExemption,
          targetDensityUnitsPerHa: 45,
          implementationYear: 2026,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Sign in to run City of Cape Town Development Charges calculations.');
        }
        if (response.status === 403) {
          throw new Error('Your workspace role does not have permission to run infrastructure simulations.');
        }
        const errPayload = await response.json().catch(() => null);
        throw new Error(errPayload?.error || `Calculation failed (HTTP ${response.status}).`);
      }

      const data = await response.json();
      if (!data?.result) {
        throw new Error('No calculation result returned by the planning API.');
      }
      setResult(data.result as InfrastructureScenarioResult);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to calculate Development Charges. Please try again.';
      setError(message);
    } finally {
      setIsCalculating(false);
    }
  };

  const isUnmappedParcelZoning = inferredCategory === null && landUseCategory === '';

  return (
    <div className="space-y-6">
      {/* Parcel Context Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-default pb-4">
        <div>
          <h2 className="text-lg font-bold text-fg-primary flex items-center gap-2">
            <Calculator className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Bulk Services Development Charges (CoCT)
          </h2>
          <p className="text-sm text-fg-secondary mt-1">
            Estimate indicative City of Cape Town six-service engineering contributions and physical utility demand for this parcel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {parcel?.erfNumber && (
            <Badge variant="secondary" className="font-mono">
              ERF {parcel.erfNumber}
            </Badge>
          )}
          <Badge variant="secondary">{resolvedSuburb}</Badge>
          {parcel?.zoning && (
            <Badge variant="secondary" className="font-mono">
              Zoning: {parcel.zoning}
            </Badge>
          )}
          {typeof parcel?.areaSqm === 'number' && parcel.areaSqm > 0 && (
            <Badge variant="secondary" className="font-mono">
              {Math.round(parcel.areaSqm).toLocaleString()} m²
            </Badge>
          )}
        </div>
      </div>

      {/* Unmapped Zoning Guardrail Banner */}
      {isUnmappedParcelZoning && (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Parcel zoning{' '}
            {parcel?.zoning?.trim() ? (
              <strong className="font-mono">{parcel.zoning.trim().toUpperCase()}</strong>
            ) : (
              'is unspecified and'
            )}{' '}
            is not mapped to a standard Development Charges land-use category. Choose a supported
            land-use category below or consult a City of Cape Town municipal civil engineer.
          </span>
        </div>
      )}

      {/* Input Form */}
      <form
        onSubmit={runCalculation}
        className="p-4 rounded-xl border border-border-default bg-muted/40 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="parcel-dc-land-use"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Land-Use Category
            </label>
            <select
              id="parcel-dc-land-use"
              value={landUseCategory}
              onChange={(e) => setLandUseCategory(e.target.value as DcLandUseCategory | '')}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="">Select a supported land-use category...</option>
              {DC_LAND_USE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="parcel-dc-baseline-units"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Existing Baseline Units
            </label>
            <input
              id="parcel-dc-baseline-units"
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
              htmlFor="parcel-dc-proposed-units"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Proposed Total Residential Units
            </label>
            <input
              id="parcel-dc-proposed-units"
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
              htmlFor="parcel-dc-baseline-gla"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Existing Commercial GLA (m²)
            </label>
            <input
              id="parcel-dc-baseline-gla"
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
              htmlFor="parcel-dc-proposed-gla"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Proposed Commercial GLA (m²)
            </label>
            <input
              id="parcel-dc-proposed-gla"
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
              htmlFor="parcel-dc-ssru-exemption"
              className="flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary cursor-pointer w-full"
            >
              <input
                id="parcel-dc-ssru-exemption"
                type="checkbox"
                checked={ssruExemption}
                onChange={(e) => setSsruExemption(e.target.checked)}
                className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span className="font-medium leading-tight">
                SSRU / Affordable Housing Relief (Verification Required)
              </span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-default">
          <p className="text-xs text-fg-secondary">
            Net additional demand is floored at zero when proposed units or GLA do not exceed baseline.
          </p>
          <Button
            type="submit"
            disabled={isCalculating}
            className="min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isCalculating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                Calculating...
              </>
            ) : (
              <>
                <Calculator className="w-4 h-4 mr-2" aria-hidden="true" />
                Calculate Development Charges
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-error-border bg-state-error-bg text-state-error text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void runCalculation()}
            className="min-h-[44px] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      )}

      {/* Initial Empty Prompt */}
      {!result && !isCalculating && !error && (
        <div className="p-6 rounded-xl border border-dashed border-border-default bg-elevated text-center space-y-2">
          <Building2 className="w-8 h-8 text-primary-600 mx-auto" aria-hidden="true" />
          <p className="text-sm font-semibold text-fg-primary">
            Ready to Estimate Bulk Services Contributions
          </p>
          <p className="text-xs text-fg-secondary max-w-md mx-auto">
            Review the baseline and proposed residential units or commercial GLA above, then select
            &ldquo;Calculate Development Charges&rdquo; to generate a six-service CoCT estimate for {resolvedSuburb}.
          </p>
        </div>
      )}

      {/* Results Display */}
      {result && result.developmentCharges && (
        <div className="space-y-6">
          <DevelopmentChargesBreakdownPanel
            estimate={result.developmentCharges}
            suburbLabel={result.input.targetSuburbOrDistrict}
          />

          {/* Physical Utility Demand Summary */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-fg-primary">
                Projected Physical Utility Demand
              </h3>
              {result.baselineSource && (
                <span className="text-xs text-fg-secondary">
                  Baseline: {result.baselineSource}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-border-default bg-elevated">
                <div className="flex items-center gap-1.5 text-xs text-fg-secondary font-medium">
                  <Droplets className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  Potable Water
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.waterDailyDemandKilolitres} kL/day
                </div>
                <span className="text-xs text-fg-secondary">
                  +{result.projected.waterBaselineComparisonDeltaPct}% vs baseline
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-border-default bg-elevated">
                <div className="flex items-center gap-1.5 text-xs text-fg-secondary font-medium">
                  <Droplets className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  Sanitation Effluent
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.sanitationDailyEffluentKilolitres} kL/day
                </div>
                <span className="text-xs text-fg-secondary">
                  +{result.projected.sanitationBaselineDeltaPct}% vs baseline
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-border-default bg-elevated">
                <div className="flex items-center gap-1.5 text-xs text-fg-secondary font-medium">
                  <Zap className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  Peak Grid Load
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.peakElectricityDemandMva} MVA
                </div>
                <span className="text-xs text-fg-secondary">ADMD 3.5 kVA/unit</span>
              </div>

              <div className="p-3.5 rounded-xl border border-border-default bg-elevated">
                <div className="flex items-center gap-1.5 text-xs text-fg-secondary font-medium">
                  <Trash2 className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  Solid Waste
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.solidWasteWeeklyTonnes} t/week
                </div>
                <span className="text-xs text-fg-secondary">18 kg/household/week</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BulkServicesDcEstimator;
