/**
 * ============================================================
 * FILE: src/components/deals/dossier/DealMemoPDFReport.tsx
 * PURPOSE:
 *   Print-styled Investment Committee (IC) Deal Acquisition Memo
 *   document for CapeWise property opportunities. Combines deal
 *   commercial terms with frozen statutory underwriting (coctFY2025),
 *   DMS 2015 zoning massing envelope, spatial evidence findings with
 *   provenance confidence tiers, and an audit-proof due-diligence trail.
 *
 * RESPONSIBILITIES:
 *   - Render institutional-grade, printable A4 acquisition memo
 *   - Format all monetary values in South African Rand (ZAR)
 *   - Display statutory rates and municipal tariffs breakdown
 *   - Visualize zoning envelope (FAR, height, coverage, uses)
 *   - Itemize spatial evidence findings with confidence badges
 *   - Display due diligence verification audit checklist
 *   - Provide formal sign-off approval lines for credit/investment committee
 *
 * ARCHITECTURE ROLE:
 *   Printable document component accepting a React ref prop from
 *   DealDossierDrawer and rendered with react-to-print. Consumes
 *   DealRecord and DealEvidenceDossier data contracts.
 *
 * KEY ELEMENTS:
 *   - DealMemoPDFReport (exported function component with ref?: React.Ref<HTMLDivElement>)
 *   - Format helpers for currency, percentages, and dates
 *   - Printable styling using standard CSS print media queries
 *
 * DEPENDENCIES:
 *   - React (useMemo)
 *   - @/types/domain (DealRecord, DEAL_STAGE_LABELS, DealStage)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/components/ui/ConfidenceBadge (ConfidenceBadge)
 *   - @/services/SpatialComputationService (coctFY2025 fallback)
 *   - lucide-react (Building2, ShieldCheck, MapPin, Calendar, CheckCircle2, Clock, AlertTriangle)
 *
 * DATA FLOW:
 *   Input:
 *     deal: DealRecord (with optional evidenceDossier and enriched fields)
 *   Output:
 *     Clean A4 printable DOM element for browser PDF print dialog
 *
 * CHANGE NOTES:
 *   - 2026-09-25: Created for Task 03 of evidence-to-decision-pipeline campaign.
 *     Implements 1-click Investment Committee Deal Memo export with
 *     coctFY2025 single-source rates math and due diligence checklist audit.
 *   - 2026-10-28: Declared `token-exempt-file` — this A4 deliverable prints on
 *     paper, so its ink colours must NOT flip with the app's dark theme.
 *
 * token-exempt-file: printable A4 dossier — paper is theme-independent, so slate ink is the intended output colour (LPD-005 does not apply)
 *
 * AI AGENT NOTES:
 *   - Never use Recharts in this printable container (prevents React 19 infinite render loop)
 *   - High-contrast typography optimized for monochrome and color laser printing
 *   - Respect EPSG:4326 coordinate representation if coordinates are present
 * ============================================================
 */

import React from 'react';
import type { DealRecord } from '@/types/domain';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Table, TableHead } from '@/components/ui/Table';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { formatZar } from '@/utils/formatters';
import { Building2, ShieldCheck, MapPin, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useTenantBranding } from '@/services/branding/clientBranding';
import type { BrandingResolutionInput, ResolvedPdfBranding } from '@/services/branding/types';

interface DealMemoPDFReportProps {
  deal: DealRecord & {
    zoning?: string;
    floorFactor?: number;
    capRate?: number;
    monthlyRatesZar?: number;
    netAnnualYield?: number | null;
  };
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  ref?: React.Ref<HTMLDivElement>;
}

const DEAL_MEMO_ZAR_OPTIONS = { fallback: 'R 0' } as const;

function formatDate(isoString: string | undefined | null): string {
  if (!isoString) return new Date().toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
  try {
    return new Date(isoString).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return String(isoString);
  }
}

export const DealMemoPDFReport = ({ deal, branding, ref }: DealMemoPDFReportProps) => {
  const dossier = deal.evidenceDossier;
  const resolvedBranding = useTenantBranding(branding);
  const [logoLoadFailed, setLogoLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setLogoLoadFailed(false);
  }, [resolvedBranding.logoUrl]);

  // Resolve statutory rates math: either from frozen dossier or canonical coctFY2025()
  const ratesData = React.useMemo(() => {
    if (dossier?.statutoryUnderwriting) {
      return {
        valuationZar: dossier.statutoryUnderwriting.valuationZar,
        taxableValuationZar: dossier.statutoryUnderwriting.taxableValuationZar,
        rebateDeductionZar: dossier.statutoryUnderwriting.rebateDeductionZar,
        rateFactor: dossier.statutoryUnderwriting.rateFactor,
        monthlyRatesZar: dossier.statutoryUnderwriting.monthlyRatesZar,
        waterCharge: dossier.statutoryUnderwriting.fixedWaterTariffZar,
        electricityCharge: dossier.statutoryUnderwriting.fixedElectricityServiceZar,
        refuseCharge: dossier.statutoryUnderwriting.fixedRefuseChargeZar,
        totalMonthlyOverhead: dossier.statutoryUnderwriting.totalMonthlyMunicipalCostZar,
        formulaRef: dossier.statutoryUnderwriting.formulaReference,
        fiscalYear: dossier.statutoryUnderwriting.fiscalYear,
      };
    }

    const matrix = coctFY2025(deal.value || 0, deal.zoning || 'Single Residential 1');
    const factor = matrix.isCommercial ? matrix.band.commercialRateFactor : matrix.band.residentialRateFactor;

    return {
      valuationZar: deal.value || 0,
      taxableValuationZar: matrix.taxableValueZar,
      rebateDeductionZar: matrix.exemptValueZar,
      rateFactor: factor,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      waterCharge: matrix.monthlyWaterBaseZar,
      electricityCharge: matrix.monthlyElectricityBaseZar,
      refuseCharge: matrix.monthlyRefuseBaseZar,
      totalMonthlyOverhead: matrix.totalMonthlyUtilityEstimateZar,
      formulaRef: `CoCT MPRA FY2025 (${matrix.band.tier})`,
      fiscalYear: 'FY2025',
    };
  }, [dossier, deal.value, deal.zoning]);

  const zoningInfo = React.useMemo(() => {
    const env = dossier?.zoningEnvelope;
    const rawCode =
      env?.zoningCode?.trim() ||
      (deal.zoning && deal.zoning !== 'Unverified' ? deal.zoning.trim() : '');
    const floorFactor =
      typeof env?.floorFactor === 'number' && Number.isFinite(env.floorFactor)
        ? env.floorFactor
        : typeof deal.floorFactor === 'number' && Number.isFinite(deal.floorFactor)
          ? deal.floorFactor
          : null;
    const maxHeightMeters =
      typeof env?.maxHeightMeters === 'number' && Number.isFinite(env.maxHeightMeters)
        ? env.maxHeightMeters
        : null;
    const maxCoveragePercent =
      typeof env?.maxCoveragePercent === 'number' && Number.isFinite(env.maxCoveragePercent)
        ? env.maxCoveragePercent
        : null;
    const primaryPermittedUses =
      Array.isArray(env?.primaryPermittedUses) && env.primaryPermittedUses.length > 0
        ? env.primaryPermittedUses
        : [];

    return {
      zoningCode: rawCode || null,
      category: env?.category?.trim() || null,
      floorFactor,
      maxHeightMeters,
      maxCoveragePercent,
      primaryPermittedUses,
      isUnverified:
        !rawCode &&
        floorFactor === null &&
        maxHeightMeters === null &&
        maxCoveragePercent === null,
    };
  }, [dossier, deal.zoning, deal.floorFactor]);

  const hasVerifiedYield =
    typeof deal.netAnnualYield === 'number' && Number.isFinite(deal.netAnnualYield);

  const spatialFindings = dossier?.spatialFindings ?? [];
  const dueDiligenceList = dossier?.dueDiligenceChecklist ?? [];
  const verifiedCount = dueDiligenceList.filter(item => item.status === 'verified').length;
  const isAllVerified = dueDiligenceList.length > 0 && verifiedCount === dueDiligenceList.length;

  return (
    <div
      ref={ref}
      className="p-8 bg-white text-slate-900 font-sans max-w-[210mm] mx-auto min-h-[297mm] print:p-6 print:m-0 print:max-w-none print:w-full print:bg-white print:text-black leading-normal text-xs"
      style={{ boxSizing: 'border-box' }}
    >
      {/* Header with Institutional Branding */}
      <div
        className="border-b-2 pb-4 mb-6"
        style={{ borderColor: resolvedBranding.primaryColorHex }}
      >
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-1">
              {resolvedBranding.isWhiteLabeled && resolvedBranding.logoUrl && !logoLoadFailed ? (
                <img
                  src={resolvedBranding.logoUrl}
                  alt={`${resolvedBranding.displayName} logo`}
                  onError={() => setLogoLoadFailed(true)}
                  className="w-10 h-10 rounded object-contain border border-slate-200 bg-white p-0.5 shrink-0"
                />
              ) : (
                <span
                  className="p-1.5 text-white rounded font-bold text-sm tracking-wider uppercase font-mono"
                  style={{ backgroundColor: resolvedBranding.primaryColorHex }}
                >
                  {resolvedBranding.badgeText}
                </span>
              )}
              <div>
                <h1 className="text-xl font-bold font-serif tracking-tight text-slate-950 uppercase">
                  {resolvedBranding.displayName}
                </h1>
                <p className="text-[10px] text-slate-500 font-mono tracking-widest uppercase">
                  Investment Committee Acquisition Memo · Confidential
                </p>
              </div>
            </div>
          </div>
          <div className="text-right font-mono text-[10px] text-slate-600 space-y-0.5">
            <div><span className="font-semibold">Date Generated:</span> {formatDate(dossier?.capturedAt)}</div>
            <div><span className="font-semibold">Snapshot:</span> {dossier ? `v${dossier.snapshotVersion} (Audit-Proof)` : 'Live Draft'}</div>
            <div><span className="font-semibold">Deal ID:</span> <span className="text-slate-800">{deal.id.slice(0, 8)}</span></div>
            <div><span className="font-semibold">Fiscal Roll:</span> {ratesData.fiscalYear}</div>
          </div>
        </div>
      </div>

      {/* Compliance / Due Diligence Status Banner */}
      <div className={`p-3 rounded-lg mb-6 border flex items-center justify-between ${
        isAllVerified
          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
          : 'bg-amber-50 border-amber-300 text-amber-900'
      }`}>
        <div className="flex items-center gap-2">
          {isAllVerified ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          )}
          <div>
            <div className="font-bold text-xs uppercase tracking-wide">
              {isAllVerified
                ? 'Statutory Due Diligence: Fully Verified & Audit-Proof'
                : `Statutory Due Diligence: Advisory Notice (${dueDiligenceList.length - verifiedCount} Pending Verification)`}
            </div>
            <p className="text-[10px] opacity-90">
              {isAllVerified
                ? 'All mandatory cadastral title deeds, zoning certificates, and statutory valuations have been verified against City of Cape Town records.'
                : 'This acquisition memo contains unverified cadastral or statutory items. Review Section 5 for outstanding due-diligence requirements before final commitment.'}
            </p>
          </div>
        </div>
        <div className="font-mono text-xs font-bold shrink-0 ml-4">
          {verifiedCount} / {dueDiligenceList.length} Verified
        </div>
      </div>

      {/* Section 1: Executive Summary & Acquisition Terms */}
      <div className="mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <Building2 className="w-3.5 h-3.5 text-sky-700" />
          1. Executive Summary & Acquisition Commercial Terms
        </h2>
        <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 p-3 rounded-lg">
          <div className="space-y-1.5">
            <div>
              <span className="text-[10px] text-slate-500 uppercase font-mono block">Project / Asset Name</span>
              <span className="font-bold text-sm text-slate-900">{deal.projectName}</span>
            </div>
            <div className="flex items-center gap-1 text-[11px] text-slate-700">
              <MapPin className="w-3 h-3 text-slate-400" />
              <span>{deal.address || 'Cape Town Metro'}</span>
            </div>
            <div className="font-mono text-[10px] text-slate-600">
              <span className="font-semibold">Cadastral Erf ID:</span> {deal.parcelId}
            </div>
            {dossier?.coordinates && (
              <div className="font-mono text-[9px] text-slate-500">
                <span className="font-semibold">WGS84 Coordinates:</span> [{dossier.coordinates[0].toFixed(5)}, {dossier.coordinates[1].toFixed(5)}] (EPSG:4326)
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-right">
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Acquisition Value</span>
              <span className="text-sm font-bold text-emerald-700 font-mono">{formatZar(deal.value, DEAL_MEMO_ZAR_OPTIONS)}</span>
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Target Net Yield</span>
              {hasVerifiedYield ? (
                <span className="text-sm font-bold text-amber-700 font-mono">{deal.netAnnualYield}%</span>
              ) : (
                <span className="text-xs font-bold text-slate-500 font-mono uppercase">Unverified</span>
              )}
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Pipeline Stage</span>
              <span className="text-xs font-bold text-slate-800">{DEAL_STAGE_LABELS[deal.stage] || deal.stage}</span>
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Priority & Target Date</span>
              <span className="text-xs font-semibold text-slate-700">
                {deal.priority || 'Medium'} · {deal.expectedCloseDate ? formatDate(deal.expectedCloseDate) : 'Unscheduled'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Statutory Municipal Rates & Utilities Underwriting */}
      <div className="mb-6">
        <h2 id="deal-memo-rates-heading" className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
          2. Statutory Rates & Municipal Utility Overhead
        </h2>
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <Table disableWrapper aria-labelledby="deal-memo-rates-heading" className="w-full text-[11px] text-left">
            <thead className="bg-slate-100 text-slate-700 font-mono text-[10px] uppercase border-b border-slate-200">
              <tr>
                <TableHead className="h-auto p-2 font-bold text-slate-700">Cost Category</TableHead>
                <TableHead className="h-auto p-2 font-bold text-slate-700">Basis & Statutory Formula</TableHead>
                <TableHead className="h-auto p-2 font-bold text-slate-700 text-right">Rate / Factor</TableHead>
                <TableHead className="h-auto p-2 font-bold text-slate-700 text-right">Monthly Cost (ZAR)</TableHead>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              <tr>
                <td className="p-2 font-semibold">Municipal Property Rates</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">
                  Taxable Valuation: {formatZar(ratesData.taxableValuationZar, DEAL_MEMO_ZAR_OPTIONS)} (after {formatZar(ratesData.rebateDeductionZar, DEAL_MEMO_ZAR_OPTIONS)} statutory rebate)
                </td>
                <td className="p-2 text-right font-mono">{(ratesData.rateFactor * 100).toFixed(2)}% p.a.</td>
                <td className="p-2 text-right font-bold text-slate-900">{formatZar(ratesData.monthlyRatesZar, DEAL_MEMO_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Water Base Service Access</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">City of Cape Town bulk infrastructure access tariff</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.waterCharge, DEAL_MEMO_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Electricity Infrastructure Access</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">Standard domestic/business grid connection availability fee</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.electricityCharge, DEAL_MEMO_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Refuse & Waste Disposal</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">City solid waste domestic container removal tariff</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.refuseCharge, DEAL_MEMO_ZAR_OPTIONS)}</td>
              </tr>
              <tr className="bg-slate-50 font-bold border-t border-slate-300">
                <td className="p-2 text-slate-950 uppercase" colSpan={2}>
                  Total Monthly Municipal Overhead
                </td>
                <td className="p-2 text-right text-[10px] text-slate-500 font-normal font-sans">
                  {ratesData.formulaRef}
                </td>
                <td className="p-2 text-right text-sm text-emerald-800 font-mono">
                  {formatZar(ratesData.totalMonthlyOverhead, DEAL_MEMO_ZAR_OPTIONS)} / mo
                </td>
              </tr>
            </tbody>
          </Table>
        </div>
      </div>

      {/* Section 3: Cadastral Extent & Zoning Development Envelope */}
      <div className="mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <Building2 className="w-3.5 h-3.5 text-sky-700" />
          3. Cadastral Extent & DMS 2015 Zoning Development Envelope
        </h2>
        <div className="grid grid-cols-4 gap-3 mb-2 font-mono text-[11px]">
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Base Zoning Code</span>
            <span className={zoningInfo.zoningCode ? 'font-bold text-slate-900' : 'font-semibold text-amber-700 uppercase'}>
              {zoningInfo.zoningCode ?? 'Unverified'}
            </span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Floor Factor (FAR)</span>
            <span className={zoningInfo.floorFactor !== null ? 'font-bold text-sky-800' : 'font-semibold text-amber-700 uppercase'}>
              {zoningInfo.floorFactor !== null ? `${zoningInfo.floorFactor} FAR` : 'Unverified'}
            </span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Max Height Limit</span>
            <span className={zoningInfo.maxHeightMeters !== null ? 'font-bold text-slate-900' : 'font-semibold text-amber-700 uppercase'}>
              {zoningInfo.maxHeightMeters !== null ? `${zoningInfo.maxHeightMeters}m` : 'Unverified'}
            </span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Max Ground Coverage</span>
            <span className={zoningInfo.maxCoveragePercent !== null ? 'font-bold text-slate-900' : 'font-semibold text-amber-700 uppercase'}>
              {zoningInfo.maxCoveragePercent !== null ? `${zoningInfo.maxCoveragePercent}%` : 'Unverified'}
            </span>
          </div>
        </div>

        {zoningInfo.category && (
          <div className="p-2 mb-2 bg-slate-50 border border-slate-200 rounded text-[10px]">
            <span className="font-semibold text-slate-700">Scheme Category: </span>
            <span className="text-slate-700">{zoningInfo.category}</span>
          </div>
        )}

        {zoningInfo.primaryPermittedUses.length > 0 ? (
          <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[10px]">
            <span className="font-semibold text-slate-700 block mb-1">Permissible Uses under Scheme Rules:</span>
            <div className="flex flex-wrap gap-1">
              {zoningInfo.primaryPermittedUses.map((use, idx) => (
                <span key={idx} className="bg-white border border-slate-300 px-2 py-0.5 rounded text-slate-700">
                  {use}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-2 bg-amber-50 border border-amber-200 rounded text-[10px] text-amber-900 font-mono">
            Zoning envelope unverified — confirm DMS 2015 zoning rights in the deal dossier before Investment Committee sign-off.
          </div>
        )}
      </div>

      {/* Section 4: Spatial Findings & Environmental Constraints */}
      <div className="mb-6">
        <h2 id="deal-memo-spatial-heading" className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
          4. Spatial Evidence & Environmental Constraints ({spatialFindings.length})
        </h2>
        {spatialFindings.length === 0 ? (
          <div className="p-3 bg-slate-50 border border-dashed border-slate-300 rounded text-center text-slate-500 text-[11px]">
            No spatial overlay constraints or buffer conflicts recorded at deal capture time.
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <Table disableWrapper aria-labelledby="deal-memo-spatial-heading" className="w-full text-[10px] text-left">
              <thead className="bg-slate-100 text-slate-700 font-mono uppercase border-b border-slate-200">
                <tr>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Finding / Overlay Constraint</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Data Source</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700 text-center">Confidence</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Details & Statutory Impact</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {spatialFindings.map((finding) => (
                  <tr key={finding.id}>
                    <td className="p-2 font-semibold text-slate-900">{finding.title}</td>
                    <td className="p-2 font-mono text-slate-500">{finding.source}</td>
                    <td className="p-2 text-center">
                      <ConfidenceBadge tier={finding.tier} size="sm" />
                    </td>
                    <td className="p-2 text-slate-700">{finding.details}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>

      {/* Section 5: Due Diligence Audit & Verification Trail */}
      <div className="mb-8">
        <h2 id="deal-memo-diligence-heading" className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <CheckCircle2 className="w-3.5 h-3.5 text-sky-700" />
          5. Due Diligence Verification Audit Trail ({verifiedCount}/{dueDiligenceList.length} Verified)
        </h2>
        {dueDiligenceList.length === 0 ? (
          <div className="p-3 bg-slate-50 border border-dashed border-slate-300 rounded text-center text-slate-500 text-[11px]">
            No outstanding due diligence requirements itemized.
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <Table disableWrapper aria-labelledby="deal-memo-diligence-heading" className="w-full text-[10px] text-left">
              <thead className="bg-slate-100 text-slate-700 font-mono uppercase border-b border-slate-200">
                <tr>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Item Category</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Verification Requirement</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700 text-center">Status</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Audit Notes / Reason Flagged</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dueDiligenceList.map((item) => (
                  <tr key={item.id} className={item.status === 'verified' ? 'bg-emerald-50/30' : ''}>
                    <td className="p-2 font-mono uppercase text-[9px] text-slate-500">{item.category}</td>
                    <td className="p-2 font-semibold text-slate-800">{item.title}</td>
                    <td className="p-2 text-center">
                      <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                        item.status === 'verified'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : item.status === 'waived'
                          ? 'bg-slate-100 text-slate-600 border border-slate-300'
                          : 'bg-amber-100 text-amber-800 border border-amber-300'
                      }`}>
                        {item.status}
                      </span>
                    </td>
                    <td className="p-2 text-slate-600 italic">{item.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>

      {/* Section 6: Investment Committee Sign-off Block */}
      <div className="border-t-2 border-slate-900 pt-4 mt-auto">
        <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-600 font-mono mb-6">
          Investment Committee Review & Final Acquisition Sign-off
        </h3>
        <div className="grid grid-cols-3 gap-6 text-[10px] font-mono">
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold text-slate-800">Acquisition Manager</div>
            <div className="text-slate-500">Signature: ______________________</div>
            <div className="text-slate-500">Date: _________________________</div>
          </div>
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold text-slate-800">Chief Investment Officer (CIO)</div>
            <div className="text-slate-500">Signature: ______________________</div>
            <div className="text-slate-500">Date: _________________________</div>
          </div>
          <div className="border-t border-slate-400 pt-2">
            <div className="font-semibold text-slate-800">Legal & Conveyancing Counsel</div>
            <div className="text-slate-500">Signature: ______________________</div>
            <div className="text-slate-500">Date: _________________________</div>
          </div>
        </div>

        <div className="text-[9px] text-slate-400 text-center mt-6 pt-3 border-t border-slate-200 space-y-1">
          {resolvedBranding.customDisclaimer && (
            <p className="text-slate-600 font-medium">{resolvedBranding.customDisclaimer}</p>
          )}
          <p>
            Prepared by {resolvedBranding.displayName} for confidential underwriting purposes only.
            Statutory rates formulas adhere to City of Cape Town Municipal Property Rates Act (MPRA) FY2025 schedules.
          </p>
        </div>
      </div>
    </div>
  );
};

DealMemoPDFReport.displayName = 'DealMemoPDFReport';
