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
 *   - @/components/deals/dossier/dealDossierDerivations (DossierDealRecord, DEAL_DOSSIER_ZAR_OPTIONS, deriveDealRatesData, deriveDealZoningInfo, deriveDueDiligenceSummary)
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
 *   - 2026-12-27: Removed hardcoded General Residential 4 fallback when
 *     evidenceDossier.zoningEnvelope is absent; renders explicit unverified
 *     zoning notice and Unavailable placeholders via dealDossierDerivations.
 *   - 2026-12-27: Delegated underwriting, zoning, and due-diligence derivations
 *     to shared dealDossierDerivations.ts helper.
 *
 *   - 2026-12-27: Retained explicit token-exempt-file print-density rationale for
 *     9px A4 dossier micro-labels after reviewing print layout fit.
 *
 * token-exempt-file: printable A4 dossier — paper is theme-independent (slate ink) and retains 9px print-density micro-labels for A4 layout fit (LPD-005 does not apply)
 *
 * AI AGENT NOTES:
 *   - Never use Recharts in this printable container (prevents React 19 infinite render loop)
 *   - High-contrast typography optimized for monochrome and color laser printing
 *   - Respect EPSG:4326 coordinate representation if coordinates are present
 * ============================================================
 */

import React from 'react';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Table, TableHead } from '@/components/ui/Table';
import { formatZar } from '@/utils/formatters';
import { Building2, ShieldCheck, MapPin, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useTenantBranding } from '@/services/branding/clientBranding';
import type { BrandingResolutionInput, ResolvedPdfBranding } from '@/services/branding/types';
import {
  DEAL_DOSSIER_ZAR_OPTIONS,
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  deriveUnderwritingNoiSummary,
  formatChecklistStatusLabel,
  formatNetAnnualYield,
  type DossierDealRecord,
} from '@/components/deals/dossier/dealDossierDerivations';

interface DealMemoPDFReportProps {
  deal: DossierDealRecord;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  ref?: React.Ref<HTMLDivElement>;
}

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
  const ratesData = React.useMemo(() => deriveDealRatesData(deal), [deal]);

  const zoningInfo = React.useMemo(() => deriveDealZoningInfo(deal), [deal]);

  const noiSummary = React.useMemo(() => deriveUnderwritingNoiSummary(deal), [deal]);

  const {
    spatialFindings,
    dueDiligenceList,
    documentBackedCount,
    selfAttestedCount,
    unbackedCount,
    isDocumentBackedComplete,
  } = deriveDueDiligenceSummary(dossier);

  const dealAttachments = deal.attachments ?? [];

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
            <div>
              <span className="font-semibold">Snapshot:</span>{' '}
              {dossier
                ? `v${dossier.snapshotVersion} (${isDocumentBackedComplete ? 'Document-Backed' : 'Advisory Draft'})`
                : 'Advisory Draft'}
            </div>
            <div><span className="font-semibold">Deal ID:</span> <span className="text-slate-800">{deal.id.slice(0, 8)}</span></div>
            <div><span className="font-semibold">Fiscal Roll:</span> {ratesData.fiscalYear}</div>
          </div>
        </div>
      </div>

      {/* Compliance / Due Diligence Status Banner */}
      <div className={`p-3 rounded-lg mb-6 border flex items-center justify-between ${
        isDocumentBackedComplete
          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
          : 'bg-amber-50 border-amber-300 text-amber-900'
      }`}>
        <div className="flex items-center gap-2">
          {isDocumentBackedComplete ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          )}
          <div>
            <div className="font-bold text-xs uppercase tracking-wide">
              {isDocumentBackedComplete
                ? 'Statutory Due Diligence: Document-Backed Due Diligence Complete'
                : `Statutory Due Diligence: Advisory Notice — Advisory Draft (${unbackedCount} Without Primary-Source Document${selfAttestedCount > 0 ? `, ${selfAttestedCount} Self-Attested` : ''})`}
            </div>
            <p className="text-[10px] opacity-90">
              {isDocumentBackedComplete
                ? 'All mandatory due-diligence items link to user-supplied primary-source artifacts listed in Section 5. Disclosure: CapeWise records user-supplied documents and does not perform live Cape Town Deeds Office or City of Cape Town registry queries.'
                : 'This acquisition memo is an Advisory Draft containing due-diligence items without primary-source document attachments. Review Section 5 before final commitment. CapeWise does not perform live Deeds Office or City of Cape Town registry queries.'}
            </p>
          </div>
        </div>
        <div className="font-mono text-xs font-bold shrink-0 ml-4">
          {documentBackedCount} / {dueDiligenceList.length} Document-Backed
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
              <span className="text-sm font-bold text-emerald-700 font-mono">{formatZar(deal.value, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Target Net Yield</span>
              <span className={`text-sm font-bold font-mono ${noiSummary?.netAnnualYield != null ? 'text-amber-700' : 'text-slate-500'}`}>
                {formatNetAnnualYield(noiSummary?.netAnnualYield)}
              </span>
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Pipeline Stage</span>
              <span className="text-xs font-bold text-slate-800">{DEAL_STAGE_LABELS[deal.stage] || deal.stage}</span>
            </div>
            <div className="bg-white p-2 rounded border border-slate-200">
              <span className="text-[9px] text-slate-500 uppercase font-mono block">Priority & Target Date</span>
              <span className="text-xs font-semibold text-slate-700">{deal.priority} · {formatDate(deal.expectedCloseDate)}</span>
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
                  Taxable Valuation: {formatZar(ratesData.taxableValuationZar, DEAL_DOSSIER_ZAR_OPTIONS)} (after {formatZar(ratesData.rebateDeductionZar, DEAL_DOSSIER_ZAR_OPTIONS)} statutory rebate)
                </td>
                <td className="p-2 text-right font-mono">{(ratesData.rateFactor * 100).toFixed(2)}% p.a.</td>
                <td className="p-2 text-right font-bold text-slate-900">{formatZar(ratesData.monthlyRatesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Water Base Service Access</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">City of Cape Town bulk infrastructure access tariff</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.waterCharge, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Electricity Infrastructure Access</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">Standard domestic/business grid connection availability fee</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.electricityCharge, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">Refuse & Waste Disposal</td>
                <td className="p-2 text-slate-600 font-sans text-[10px]">City solid waste domestic container removal tariff</td>
                <td className="p-2 text-right text-slate-500">Fixed</td>
                <td className="p-2 text-right text-slate-800">{formatZar(ratesData.refuseCharge, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
              </tr>
              <tr className="bg-slate-50 font-bold border-t border-slate-300">
                <td className="p-2 text-slate-950 uppercase" colSpan={2}>
                  Total Monthly Municipal Overhead
                </td>
                <td className="p-2 text-right text-[10px] text-slate-500 font-normal font-sans">
                  {ratesData.formulaRef}
                </td>
                <td className="p-2 text-right text-sm text-emerald-800 font-mono">
                  {formatZar(ratesData.totalMonthlyOverhead, DEAL_DOSSIER_ZAR_OPTIONS)} / mo
                </td>
              </tr>
            </tbody>
          </Table>
        </div>
      </div>

      {/* Section 2B: NOI Underwriting Summary */}
      <div className="mb-6">
        <h2 id="deal-memo-noi-heading" className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <Building2 className="w-3.5 h-3.5 text-sky-700" />
          NOI Underwriting Summary
        </h2>
        {noiSummary ? (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <Table disableWrapper aria-labelledby="deal-memo-noi-heading" className="w-full text-[11px] text-left">
              <thead className="bg-slate-100 text-slate-700 font-mono text-[10px] uppercase border-b border-slate-200">
                <tr>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Line Item</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Basis / Notes</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700 text-right">Annual Amount (ZAR)</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                <tr>
                  <td className="p-2 font-semibold">Gross Annual Rental Income</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Declared Basis: {noiSummary.incomeBasisLabel}</td>
                  <td className="p-2 text-right font-bold text-slate-900">{formatZar(noiSummary.grossAnnualRentZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Less: Vacancy Allowance</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">{noiSummary.vacancyRatePercent}% of gross annual rental income</td>
                  <td className="p-2 text-right text-slate-700">- {formatZar(noiSummary.vacancyAllowanceZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr className="bg-slate-50/70">
                  <td className="p-2 font-semibold">Effective Gross Income (EGI)</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Gross rent net of vacancy allowance</td>
                  <td className="p-2 text-right font-semibold text-slate-900">{formatZar(noiSummary.effectiveGrossIncomeZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Annual Municipal Rates</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Canonical CoCT FY2025 MPRA schedule</td>
                  <td className="p-2 text-right text-slate-800">- {formatZar(noiSummary.annualMunicipalRatesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Levies</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Body corporate / estate / HOA levies</td>
                  <td className="p-2 text-right text-slate-800">- {formatZar(noiSummary.annualLeviesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Insurance</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Building & landlord liability insurance</td>
                  <td className="p-2 text-right text-slate-800">- {formatZar(noiSummary.annualInsuranceZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Repairs & Maintenance</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Annualized repairs and preventative maintenance</td>
                  <td className="p-2 text-right text-slate-800">- {formatZar(noiSummary.annualRepairsZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr>
                  <td className="p-2 font-semibold">Management Fees</td>
                  <td className="p-2 text-slate-600 font-sans text-[10px]">Property & lease administration fees</td>
                  <td className="p-2 text-right text-slate-800">- {formatZar(noiSummary.annualManagementFeesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</td>
                </tr>
                <tr className="bg-slate-50 font-bold border-t border-slate-300">
                  <td className="p-2 text-slate-950 uppercase">Net Operating Income (NOI)</td>
                  <td className="p-2 text-[10px] text-slate-600 font-normal font-sans">
                    Total OpEx: {formatZar(noiSummary.totalOperatingExpensesZar, DEAL_DOSSIER_ZAR_OPTIONS)} · Net Yield: <strong className="font-mono text-amber-800">{formatNetAnnualYield(noiSummary.netAnnualYield)}</strong>
                  </td>
                  <td className="p-2 text-right text-sm text-emerald-800 font-mono">
                    {formatZar(noiSummary.netOperatingIncomeZar, DEAL_DOSSIER_ZAR_OPTIONS)} / yr
                  </td>
                </tr>
              </tbody>
            </Table>
          </div>
        ) : (
          <div className="p-3 bg-slate-50 border border-dashed border-slate-300 rounded text-slate-600 text-[11px]">
            <span className="font-semibold text-slate-800">Net Annual Yield: Unavailable.</span>{' '}
            No explicit NOI income and operating expense schedule has been entered for this deal.
          </div>
        )}
      </div>

      {/* Section 3: Cadastral Extent & Zoning Development Envelope */}
      <div className="mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1 mb-2.5 flex items-center gap-1.5 font-mono">
          <Building2 className="w-3.5 h-3.5 text-sky-700" />
          3. Cadastral Extent & DMS 2015 Zoning Development Envelope
        </h2>
        {!zoningInfo.isVerified && (
          <div className="p-2.5 mb-2.5 rounded border border-amber-300 bg-amber-50 text-amber-900 text-[10px] flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-bold uppercase tracking-wide">Unverified Zoning Envelope:</span>{' '}
              No frozen DMS 2015 zoning envelope was captured for this deal. Development parameters below are unavailable until verified against City of Cape Town zoning records.
            </div>
          </div>
        )}
        <div className="grid grid-cols-4 gap-3 mb-2 font-mono text-[11px]">
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Base Zoning Code</span>
            <span className="font-bold text-slate-900">{zoningInfo.zoningCode}</span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Floor Factor (FAR)</span>
            <span className="font-bold text-sky-800">
              {zoningInfo.floorFactor != null ? `${zoningInfo.floorFactor} FAR` : 'Unavailable'}
            </span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Max Height Limit</span>
            <span className="font-bold text-slate-900">
              {zoningInfo.maxHeightMeters != null ? `${zoningInfo.maxHeightMeters}m` : 'Unavailable'}
            </span>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[9px] text-slate-500 block uppercase">Max Ground Coverage</span>
            <span className="font-bold text-slate-900">
              {zoningInfo.maxCoveragePercent != null ? `${zoningInfo.maxCoveragePercent}%` : 'Unavailable'}
            </span>
          </div>
        </div>

        <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[10px]">
          <span className="font-semibold text-slate-700 block mb-1">Permissible Uses under Scheme Rules:</span>
          {zoningInfo.primaryPermittedUses.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {zoningInfo.primaryPermittedUses.map((use, idx) => (
                <span key={idx} className="bg-white border border-slate-300 px-2 py-0.5 rounded text-slate-700">
                  {use}
                </span>
              ))}
            </div>
          ) : (
            <span className="text-slate-500 font-mono">
              Unavailable — verify official DMS 2015 zoning certificate prior to Investment Committee commitment.
            </span>
          )}
        </div>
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
          5. Due Diligence Verification Audit Trail ({documentBackedCount}/{dueDiligenceList.length} Document-Backed)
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
                  <TableHead className="h-auto p-2 font-bold text-slate-700 text-center">Attestation Tier</TableHead>
                  <TableHead className="h-auto p-2 font-bold text-slate-700">Primary-Source Document & Audit Notes</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dueDiligenceList.map((item) => {
                  const linkedAttachment = item.evidence
                    ? dealAttachments.find((att) => att.id === item.evidence?.attachmentId)
                    : undefined;
                  return (
                    <tr key={item.id} className={item.status === 'document_backed' ? 'bg-emerald-50/30' : ''}>
                      <td className="p-2 font-mono uppercase text-[9px] text-slate-500">{item.category}</td>
                      <td className="p-2 font-semibold text-slate-800">{item.title}</td>
                      <td className="p-2 text-center">
                        <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                          item.status === 'document_backed'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : item.status === 'waived'
                            ? 'bg-slate-100 text-slate-600 border border-slate-300'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}>
                          {formatChecklistStatusLabel(item.status)}
                        </span>
                      </td>
                      <td className="p-2 text-slate-600">
                        {item.status === 'document_backed' && item.evidence ? (
                          <div className="space-y-0.5 font-mono text-[9px] text-slate-700">
                            <div>
                              <span className="font-semibold">{item.evidence.issuingAuthority}</span> · Ref: {item.evidence.documentReference} · Issued: {item.evidence.issueDate}
                            </div>
                            <div className="text-slate-500">
                              Artifact: {linkedAttachment?.name ?? item.evidence.attachmentId} · Reviewer: {item.evidence.attestedByUid}
                            </div>
                            {item.notes && <div className="font-sans italic text-slate-500">{item.notes}</div>}
                          </div>
                        ) : (
                          <span className="italic">{item.notes || '—'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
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

export {
  buildDealMemoPdfBytes,
  type DealMemoPdfDeal,
  type DealMemoPdfOptions,
} from '@/services/pdf/dealMemoPdfBuilder';
