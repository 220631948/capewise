/**
 * ============================================================
 * FILE: src/components/planning/BulkServicesDcEstimator.tsx
 * PURPOSE:
 *   Interactive City of Cape Town (CoCT) Bulk Services Development
 *   Charges (DC) estimator and itemized six-service breakdown panel
 *   under SPLUMA Section 49, MPBL Sections 66 and 100(2)(b), and
 *   CoCT Development Charges Policy 41358 (FY 2026/27).
 *   Calls POST /api/planning/simulate-infrastructure to compute
 *   rand-value Development Charges alongside physical utility demand.
 *
 * RESPONSIBILITIES:
 *   - Present parcel suburb, ERF, zoning, and erf area context
 *   - Fail closed on unmapped or blank zoning codes by prompting the
 *     user to select a supported land-use category or request a
 *     municipal civil-engineer assessment
 *   - Forward parcel.areaSqm (`erfAreaSqm`) and `zoningCode` to
 *     POST /api/planning/simulate-infrastructure for SR1 erf-size tiering
 *   - Gate SSRU / subsidised housing relief behind structured Policy 41358
 *     eligibility inputs so unverified claims retain full gross liability
 *   - Render itemized six-service CoCT DC charges, totals, physical
 *     utility demand metrics, tariff provenance, expiry warnings, and
 *     verified statutory advisory disclaimer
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
 *   - @/services/permitwise/statutoryCitationRegistry (getStatutoryCitation)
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
 *   - 2026-12-29: Upgraded to FY 2026/27 Policy 41358, registry-backed
 *     citations, erfAreaSqm forwarding, fail-closed unmapped zoning,
 *     and structured SSRU / subsidised housing eligibility inputs.
 *
 * AI AGENT NOTES:
 *   - Uses only semantic design tokens from src/index.css.
 *   - Displays mandatory Policy 41358 statutory advisory disclaimer and
 *     tariff effective date on all estimates.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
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
import { getStatutoryCitation } from '@/services/permitwise/statutoryCitationRegistry';
import type {
  DcApprovedHousingProgramme,
  DcExemptionPathway,
  DcLandUseCategory,
  DevelopmentChargesEstimate,
  InfrastructureScenarioResult,
} from '@/types/planning';

const DC_POLICY_CITATION = getStatutoryCitation('DEVELOPMENT_CHARGES_POLICY_41358');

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

const EXEMPTION_PATHWAY_OPTIONS: ReadonlyArray<{
  value: DcExemptionPathway;
  label: string;
}> = [
  { value: 'none', label: 'Select a Policy 41358 relief pathway...' },
  { value: 'ssru_qualifying', label: 'Small-Scale Rental Units (SSRU — ≤ 8 units, ≤ 100 m²)' },
  { value: 'subsidised_housing_programme', label: 'Approved Subsidised Housing Programme (BNG / FLISP / SHRA / CRU)' },
];

const APPROVED_PROGRAMME_OPTIONS: ReadonlyArray<{
  value: DcApprovedHousingProgramme;
  label: string;
}> = [
  { value: 'bng_rdp', label: 'BNG / RDP State-Subsidised Housing' },
  { value: 'flisp', label: 'FLISP / First Home Finance' },
  { value: 'social_housing_shra', label: 'SHRA Accredited Social Housing' },
  { value: 'cru', label: 'Community Residential Units (CRU)' },
];

export interface DevelopmentChargesBreakdownPanelProps {
  estimate: DevelopmentChargesEstimate;
  suburbLabel?: string;
}

export const DevelopmentChargesBreakdownPanel: React.FC<DevelopmentChargesBreakdownPanelProps> = ({
  estimate,
  suburbLabel,
}) => {
  const isUnmapped = estimate.status === 'unmapped_zoning';
  const hasZeroDelta =
    !isUnmapped &&
    estimate.netAdditionalUnits === 0 &&
    estimate.netAdditionalCommercialFloorAreaM2 === 0;

  if (isUnmapped) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1.5"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Unmapped Zoning — Manual Land-Use Selection or Civil Engineer Assessment Required</span>
          </div>
          <p className="leading-relaxed">
            {estimate.unmappedZoningReason ||
              'This parcel zoning does not map to a standard CoCT DC Policy 41358 tariff category. Select a supported land-use category or request a formal assessment from City of Cape Town municipal civil engineers.'}
          </p>
        </div>

        <div
          role="note"
          aria-label="Policy 41358 Development Charges Advisory Disclaimer"
          className="p-4 rounded-xl border border-border-default bg-elevated text-fg-secondary text-xs space-y-1"
        >
          <div className="font-semibold text-fg-primary flex items-center gap-1.5">
            <Info className="w-4 h-4 shrink-0 text-primary-600" aria-hidden="true" />
            <span>{estimate.statutoryReference || DC_POLICY_CITATION.fullCitation} — Advisory Notice</span>
          </div>
          <p className="leading-relaxed">{estimate.disclaimer}</p>
        </div>
      </div>
    );
  }

  const netPayableZar = estimate.netPayableZar ?? 0;
  const netPayableInclVatZar = estimate.netPayableInclVatZar ?? 0;
  const estimatedVatZar = estimate.estimatedVatZar ?? 0;
  const grossTotalZar = estimate.grossTotalZar ?? 0;
  const exemptionDiscountZar = estimate.exemptionDiscountZar ?? 0;

  return (
    <div className="space-y-4">
      {/* Expired Tariff Schedule Warning */}
      {estimate.tariffScheduleExpired && estimate.tariffExpiryNotice && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-state-warning text-xs flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{estimate.tariffExpiryNotice}</span>
        </div>
      )}

      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Net Payable DC (Excl. VAT)
          </span>
          <div className="text-xl font-bold text-fg-primary font-mono mt-1">
            {formatZar(netPayableZar)}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            {suburbLabel || CAPE_TOWN_METRO_BASELINE_LABEL}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Est. Total (Incl. {estimate.vatRatePct}% VAT)
          </span>
          <div className="text-xl font-bold text-primary-600 font-mono mt-1">
            {formatZar(netPayableInclVatZar)}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            VAT: {formatZar(estimatedVatZar)}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Gross DC &amp; Relief
          </span>
          <div className="text-xl font-bold text-fg-primary font-mono mt-1">
            {formatZar(grossTotalZar)}
          </div>
          <span className="text-xs text-state-success mt-1 block">
            {exemptionDiscountZar > 0
              ? `Verified relief: -${formatZar(exemptionDiscountZar)}`
              : estimate.exemptionStatus === 'unverified'
              ? 'Relief unverified — full gross retained'
              : 'No exemption applied'}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
            Tariff Effective Date
          </span>
          <div className="text-xl font-bold text-fg-primary font-mono mt-1">
            {estimate.tariffEffectiveDate}
          </div>
          <span className="text-xs text-fg-secondary mt-1 block">
            {estimate.financialYear} ({estimate.tariffScheduleVersion})
          </span>
        </div>
      </div>

      {/* Zero-delta Notice */}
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

      {/* Verified Exemption Notice */}
      {estimate.exemptionStatus === 'verified' && estimate.exemptionReason && (
        <div
          role="status"
          className="p-3 rounded-lg border border-state-success-border bg-state-success-bg text-state-success text-xs flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{estimate.exemptionReason}</span>
        </div>
      )}

      {/* Unverified Exemption Notice (Full Gross Retained) */}
      {estimate.exemptionStatus === 'unverified' && estimate.exemptionReason && (
        <div
          role="status"
          className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1.5"
        >
          <div className="flex items-start gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{estimate.exemptionReason}</span>
          </div>
          {estimate.exemptionVerificationNotes.length > 0 && (
            <ul className="list-disc pl-6 space-y-0.5">
              {estimate.exemptionVerificationNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Six-Service Itemized Breakdown Table */}
      <div className="rounded-xl border border-border-default bg-elevated overflow-hidden">
        <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-fg-primary">
              Itemized Six-Service Development Charges (Policy 41358)
            </h3>
            <p className="text-xs text-fg-secondary">
              Net delta: +{estimate.netAdditionalUnits} residential units
              {estimate.netAdditionalCommercialFloorAreaM2 > 0
                ? ` · +${estimate.netAdditionalCommercialFloorAreaM2.toLocaleString()} m² GLA`
                : ''}
              {estimate.sr1ErfSizeTierLabel ? ` · ${estimate.sr1ErfSizeTierLabel}` : ''}
            </p>
          </div>
          <Badge variant="secondary" className="text-xs font-mono">
            {estimate.financialYear} · Effective {estimate.tariffEffectiveDate}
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
                  Net Demand
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Unit Cost (Excl. VAT)
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Gross Charge
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Exemption
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                  Net Charge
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
                    {item.demandQuantity} {item.engineeringUnit}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-fg-secondary">
                    {formatZar(item.unitEngineeringCostZar)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-fg-primary">
                    {formatZar(item.grossChargeZar)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-state-success">
                    {item.exemptionDiscountZar > 0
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
                <td colSpan={4} className="px-4 py-3 text-fg-primary">
                  Total Estimated Development Charges (Excl. VAT)
                </td>
                <td className="px-4 py-3 text-right font-mono text-fg-primary">
                  {formatZar(grossTotalZar)}
                </td>
                <td className="px-4 py-3 text-right font-mono text-state-success">
                  {exemptionDiscountZar > 0
                    ? `-${formatZar(exemptionDiscountZar)}`
                    : 'R 0'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-primary-600">
                  {formatZar(netPayableZar)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Policy 41358 Statutory Advisory Disclaimer */}
      <div
        role="note"
        aria-label="Policy 41358 Development Charges Advisory Disclaimer"
        className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1"
      >
        <div className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{estimate.statutoryReference || DC_POLICY_CITATION.fullCitation} — Advisory Notice</span>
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

  const [landUseCategory, setLandUseCategory] = useState<DcLandUseCategory | ''>(
    inferredCategory ?? '',
  );
  const [baselineUnits, setBaselineUnits] = useState<number>(1);
  const [proposedUnits, setProposedUnits] = useState<number>(4);
  const [baselineGlaM2, setBaselineGlaM2] = useState<number>(0);
  const [proposedGlaM2, setProposedGlaM2] = useState<number>(0);

  // Structured Policy 41358 exemption eligibility state
  const [reliefRequested, setReliefRequested] = useState<boolean>(false);
  const [exemptionPathway, setExemptionPathway] = useState<DcExemptionPathway>('none');
  const [unitFloorAreaM2, setUnitFloorAreaM2] = useState<string>('');
  const [municipalValuationZar, setMunicipalValuationZar] = useState<string>('');
  const [approvedProgramme, setApprovedProgramme] = useState<DcApprovedHousingProgramme | ''>('');
  const [programmeConfirmed, setProgrammeConfirmed] = useState<boolean>(false);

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

      const parsedFloorArea = Number(unitFloorAreaM2);
      const parsedValuation = Number(municipalValuationZar);

      const response = await fetchWithAuthRetry('/api/planning/simulate-infrastructure', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          scenarioName: scenarioLabel,
          targetSuburbOrDistrict: resolvedSuburb,
          ...(landUseCategory ? { landUseCategory } : {}),
          ...(parcel?.zoning?.trim() ? { zoningCode: parcel.zoning.trim() } : {}),
          ...(typeof parcel?.areaSqm === 'number' && parcel.areaSqm > 0
            ? { erfAreaSqm: Math.round(parcel.areaSqm) }
            : {}),
          baselineUnits: Math.max(0, Math.round(Number(baselineUnits) || 0)),
          projectedNewUnits: Math.max(0, Math.round(Number(proposedUnits) || 0)),
          baselineCommercialFloorAreaM2: Math.max(0, Math.round(Number(baselineGlaM2) || 0)),
          commercialFloorAreaM2: Math.max(0, Math.round(Number(proposedGlaM2) || 0)),
          ssruOrAffordableExemption: reliefRequested,
          exemptionEligibility: reliefRequested
            ? {
                requested: true,
                pathway: exemptionPathway,
                zoningCode: parcel?.zoning?.trim() || null,
                unitFloorAreaM2:
                  unitFloorAreaM2.trim() !== '' && Number.isFinite(parsedFloorArea) && parsedFloorArea > 0
                    ? parsedFloorArea
                    : null,
                municipalValuationZar:
                  municipalValuationZar.trim() !== '' && Number.isFinite(parsedValuation) && parsedValuation > 0
                    ? parsedValuation
                    : null,
                approvedHousingProgramme: approvedProgramme || null,
                municipalProgrammeConfirmed: programmeConfirmed,
              }
            : {
                requested: false,
                pathway: 'none',
              },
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

  return (
    <div className="space-y-6">
      {/* Parcel Context Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-default pb-4">
        <div>
          <h2 className="text-lg font-bold text-fg-primary flex items-center gap-2">
            <Calculator className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Bulk Services Development Charges (CoCT Policy 41358)
          </h2>
          <p className="text-sm text-fg-secondary mt-1">
            Estimate indicative FY 2026/27 City of Cape Town six-service engineering contributions and physical utility demand for this parcel.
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

      {/* Unmapped Zoning Notice */}
      {inferredCategory === null && !landUseCategory && (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Zoning &ldquo;{parcel?.zoning?.trim() || 'Unassigned'}&rdquo; is not mapped to a standard CoCT DC Policy 41358 tariff category.
            Select a supported land-use category below to run an indicative estimate, or request a formal municipal civil-engineer assessment.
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
              <option value="">Select supported land-use category...</option>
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
                checked={reliefRequested}
                onChange={(e) => setReliefRequested(e.target.checked)}
                className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span className="font-medium leading-tight">
                Evaluate SSRU / Subsidised Housing Relief
              </span>
            </label>
          </div>
        </div>

        {/* Structured Policy 41358 Eligibility Gate Inputs */}
        {reliefRequested && (
          <div className="p-3.5 rounded-lg border border-border-default bg-elevated space-y-3">
            <div className="text-xs font-semibold text-fg-primary">
              Policy 41358 Exemption Eligibility Verification
            </div>
            <p className="text-xs text-fg-secondary">
              Discounts apply only when structured eligibility thresholds are satisfied. Unverified claims retain full gross charges.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="parcel-dc-exemption-pathway"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  Relief Pathway
                </label>
                <select
                  id="parcel-dc-exemption-pathway"
                  value={exemptionPathway}
                  onChange={(e) => setExemptionPathway(e.target.value as DcExemptionPathway)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {EXEMPTION_PATHWAY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="parcel-dc-unit-floor-area"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  Avg. Unit Floor Area (m², ≤ 100 m²)
                </label>
                <input
                  id="parcel-dc-unit-floor-area"
                  type="number"
                  min={1}
                  max={10000}
                  placeholder="e.g. 60"
                  value={unitFloorAreaM2}
                  onChange={(e) => setUnitFloorAreaM2(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              {exemptionPathway === 'ssru_qualifying' && (
                <div>
                  <label
                    htmlFor="parcel-dc-municipal-valuation"
                    className="block text-xs font-semibold text-fg-primary mb-1"
                  >
                    Municipal Valuation (ZAR, ≤ R 500,000)
                  </label>
                  <input
                    id="parcel-dc-municipal-valuation"
                    type="number"
                    min={1}
                    max={500000000}
                    placeholder="e.g. 420000"
                    value={municipalValuationZar}
                    onChange={(e) => setMunicipalValuationZar(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              )}

              {exemptionPathway === 'subsidised_housing_programme' && (
                <>
                  <div>
                    <label
                      htmlFor="parcel-dc-housing-programme"
                      className="block text-xs font-semibold text-fg-primary mb-1"
                    >
                      Approved Housing Programme
                    </label>
                    <select
                      id="parcel-dc-housing-programme"
                      value={approvedProgramme}
                      onChange={(e) =>
                        setApprovedProgramme(e.target.value as DcApprovedHousingProgramme | '')
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <option value="">Select housing programme...</option>
                      {APPROVED_PROGRAMME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end">
                    <label
                      htmlFor="parcel-dc-programme-confirmed"
                      className="flex items-center gap-2 min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary cursor-pointer w-full"
                    >
                      <input
                        id="parcel-dc-programme-confirmed"
                        type="checkbox"
                        checked={programmeConfirmed}
                        onChange={(e) => setProgrammeConfirmed(e.target.checked)}
                        className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <span className="font-medium leading-tight">
                        CoCT Human Settlements Approval Confirmed
                      </span>
                    </label>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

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
            &ldquo;Calculate Development Charges&rdquo; to generate a six-service Policy 41358 estimate for {resolvedSuburb}.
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
                  Peak Grid Load (Energy Directorate)
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.peakElectricityDemandMva} MVA
                </div>
                <span className="text-xs text-fg-secondary">Separate CoCT Energy Directorate tariff</span>
              </div>

              <div className="p-3.5 rounded-xl border border-border-default bg-elevated">
                <div className="flex items-center gap-1.5 text-xs text-fg-secondary font-medium">
                  <Trash2 className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  Solid Waste
                </div>
                <div className="text-lg font-bold font-mono text-fg-primary mt-1">
                  +{result.projected.solidWasteWeeklyTonnes} t/week
                </div>
                <span className="text-xs text-fg-secondary">Coupled with Policy 41358 DC</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BulkServicesDcEstimator;
