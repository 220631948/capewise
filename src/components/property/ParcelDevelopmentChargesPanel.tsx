/**
 * ============================================================
 * FILE: src/components/property/ParcelDevelopmentChargesPanel.tsx
 * PURPOSE:
 *   Interactive parcel-level Bulk Engineering Services & City of Cape Town
 *   Development Charges (DC) calculator for ParcelDetailPage. Pre-populates
 *   existing baseline rights from parcel zoning and erf area, computes
 *   itemized six-service rand-value charges via the canonical CoCT DC engine
 *   and authenticated POST /api/planning/development-charges API, supports
 *   annual 1 July escalation and statutory exemptions (Subsidized, Affordable,
 *   SSRU), and exports a vector PDF summary.
 *
 * RESPONSIBILITIES:
 *   - Pre-fill erf extent, zoning, and baseline lawful land-use context
 *   - Support residential unit categories and non-residential GLA inputs (m²)
 *   - Support 1 July financial year selection and escalation comparison
 *   - Apply statutory exemptions/rebates with line-item deduction visibility
 *   - Export vector PDF Development Charges schedule via dynamic dossierPdfService import
 *   - Display mandatory MPBL Item 139 statutory advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded secondary tab panel mounted inside src/pages/app/ParcelDetailPage.tsx
 *   under the `bulk_services_dc` tab.
 *
 * KEY ELEMENTS:
 *   - ParcelDevelopmentChargesPanel
 *   - deriveBaselineFromParcel(zoningCode, areaSqm)
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo, useCallback)
 *   - lucide-react (Calculator, Download, AlertTriangle, CheckCircle2, TrendingUp, RefreshCw)
 *   - @/components/ui/Button, @/components/ui/Badge
 *   - @/services/planning/CoctDevelopmentChargesService
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: parcelData (erfNumber, suburb, zoning, areaSqm, coordinates)
 *   Output: Six-service CoCT DC schedule, escalation comparison, and vector PDF download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for parcel-level six-service CoCT DC workflow.
 *
 * AI AGENT NOTES:
 *   - Use only semantic design tokens from src/index.css (no raw hex, slate/zinc/white/black).
 *   - Dynamically import @/services/dossierPdfService on export click to preserve lazy-chunk boundaries.
 * ============================================================
 */

import React, { useState, useMemo, useCallback } from 'react';
import {
  Calculator,
  Download,
  AlertTriangle,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import {
  AVAILABLE_DC_FINANCIAL_YEARS,
  CoctDevelopmentChargesService,
  DEFAULT_DC_FINANCIAL_YEAR,
  NON_RESIDENTIAL_CATEGORY_LABELS,
  RESIDENTIAL_CATEGORY_LABELS,
  type DevelopmentChargeEscalationComparison,
  type DevelopmentChargeFinancialYear,
  type DevelopmentChargeInput,
  type DevelopmentChargeResult,
  type NonResidentialLandUseCategory,
  type ResidentialLandUseCategory,
} from '@/services/planning/CoctDevelopmentChargesService';

export interface ParcelDevelopmentChargesPanelProps {
  erfNumber?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  areaSqm?: number | null;
  coordinates?: [number, number] | null;
}

interface LandUseFormState {
  single_residential: number;
  general_residential: number;
  flats: number;
  second_third_dwelling: number;
  retail: number;
  office: number;
  industrial: number;
  warehouse: number;
  community: number;
}

const EMPTY_FORM: LandUseFormState = {
  single_residential: 0,
  general_residential: 0,
  flats: 0,
  second_third_dwelling: 0,
  retail: 0,
  office: 0,
  industrial: 0,
  warehouse: 0,
  community: 0,
};

function formatZar(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `R ${Math.round(safe).toLocaleString('en-ZA')}`;
}

export function deriveBaselineFromParcel(
  zoningCode?: string | null,
  areaSqm?: number | null,
): { baseline: LandUseFormState; defaultProposed: LandUseFormState } {
  const zone = String(zoningCode || 'SR1').toUpperCase().trim();
  const area = Number(areaSqm) > 0 ? Math.round(Number(areaSqm)) : 540;

  if (zone.startsWith('GB') || zone.startsWith('LB')) {
    const baseOffice = Math.max(100, Math.round(area * 0.4));
    return {
      baseline: { ...EMPTY_FORM, office: baseOffice },
      defaultProposed: { ...EMPTY_FORM, office: Math.round(baseOffice * 1.8), retail: 250 },
    };
  }
  if (zone.startsWith('MU')) {
    const baseRetail = Math.max(100, Math.round(area * 0.3));
    return {
      baseline: { ...EMPTY_FORM, retail: baseRetail, flats: 2 },
      defaultProposed: { ...EMPTY_FORM, retail: Math.round(baseRetail * 1.5), flats: 12 },
    };
  }
  if (zone.startsWith('GI') || zone.startsWith('LI')) {
    const baseInd = Math.max(200, Math.round(area * 0.45));
    return {
      baseline: { ...EMPTY_FORM, industrial: baseInd },
      defaultProposed: { ...EMPTY_FORM, industrial: Math.round(baseInd * 1.6), warehouse: 300 },
    };
  }
  if (zone.startsWith('GR')) {
    const baseUnits = Math.max(2, Math.round(area / 250));
    return {
      baseline: { ...EMPTY_FORM, general_residential: baseUnits },
      defaultProposed: { ...EMPTY_FORM, flats: baseUnits + 8 },
    };
  }
  // Default SR1 / SR2 single residential
  return {
    baseline: { ...EMPTY_FORM, single_residential: 1 },
    defaultProposed: { ...EMPTY_FORM, single_residential: 1, second_third_dwelling: 2 },
  };
}

function toLandUseMix(form: LandUseFormState) {
  return {
    residential: {
      single_residential: form.single_residential,
      general_residential: form.general_residential,
      flats: form.flats,
      second_third_dwelling: form.second_third_dwelling,
    },
    nonResidentialGlaM2: {
      retail: form.retail,
      office: form.office,
      industrial: form.industrial,
      warehouse: form.warehouse,
      community: form.community,
    },
  };
}

export const ParcelDevelopmentChargesPanel: React.FC<ParcelDevelopmentChargesPanelProps> = ({
  erfNumber,
  suburb,
  zoningCode,
  areaSqm,
  coordinates,
}) => {
  const initial = useMemo(() => deriveBaselineFromParcel(zoningCode, areaSqm), [zoningCode, areaSqm]);

  const [financialYear, setFinancialYear] = useState<DevelopmentChargeFinancialYear>(
    DEFAULT_DC_FINANCIAL_YEAR,
  );
  const [baseline, setBaseline] = useState<LandUseFormState>(initial.baseline);
  const [proposed, setProposed] = useState<LandUseFormState>(initial.defaultProposed);
  const [subsidizedHousing, setSubsidizedHousing] = useState(false);
  const [affordableHousing, setAffordableHousing] = useState(false);
  const [ssruExemption, setSsruExemption] = useState(false);

  const [serverResult, setServerResult] = useState<DevelopmentChargeResult | null>(null);
  const [serverEscalation, setServerEscalation] =
    useState<DevelopmentChargeEscalationComparison | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const resolvedErf = erfNumber?.trim() || 'Unassigned';
  const resolvedSuburb = suburb?.trim() || 'Cape Town Metro';
  const resolvedZone = zoningCode?.trim().toUpperCase() || 'SR1';

  const dcInput: DevelopmentChargeInput = useMemo(
    () => ({
      financialYear,
      suburb: resolvedSuburb,
      erfNumber: resolvedErf,
      zoningCode: resolvedZone,
      erfAreaM2: areaSqm ?? undefined,
      baseline: toLandUseMix(baseline),
      proposed: toLandUseMix(proposed),
      exemptions: {
        subsidizedHousing,
        affordableHousing,
        ssruExemption,
      },
    }),
    [
      financialYear,
      resolvedSuburb,
      resolvedErf,
      resolvedZone,
      areaSqm,
      baseline,
      proposed,
      subsidizedHousing,
      affordableHousing,
      ssruExemption,
    ],
  );

  // Instant canonical computation for responsive UX, synchronized with server API on demand
  const localResult = useMemo(() => CoctDevelopmentChargesService.calculate(dcInput), [dcInput]);
  const localEscalation = useMemo(
    () => CoctDevelopmentChargesService.compareEscalation(dcInput),
    [dcInput],
  );

  const activeResult = serverResult ?? localResult;
  const activeEscalation = serverEscalation ?? localEscalation;

  const updateBaselineField = (field: keyof LandUseFormState, raw: string) => {
    const val = Math.max(0, Number(raw) || 0);
    setServerResult(null);
    setServerEscalation(null);
    setBaseline((prev) => ({ ...prev, [field]: val }));
  };

  const updateProposedField = (field: keyof LandUseFormState, raw: string) => {
    const val = Math.max(0, Number(raw) || 0);
    setServerResult(null);
    setServerEscalation(null);
    setProposed((prev) => ({ ...prev, [field]: val }));
  };

  const handleServerRecalculate = useCallback(async () => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      const response = await fetchWithAuthRetry('/api/planning/development-charges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dcInput),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `Server calculation unavailable (HTTP ${response.status}).`);
      }
      const data = (await response.json()) as {
        result?: DevelopmentChargeResult;
        escalationComparison?: DevelopmentChargeEscalationComparison;
      };
      if (data.result) {
        setServerResult(data.result);
      }
      if (data.escalationComparison) {
        setServerEscalation(data.escalationComparison);
      }
    } catch (err: unknown) {
      setSyncError(
        err instanceof Error
          ? `${err.message} Showing canonical local tariff calculation.`
          : 'Unable to reach server; showing canonical local tariff calculation.',
      );
    } finally {
      setIsSyncing(false);
    }
  }, [dcInput]);

  const handleExportPdf = useCallback(async () => {
    setIsExportingPdf(true);
    setPdfError(null);
    try {
      const { buildDevelopmentChargesPdf } = await import('@/services/dossierPdfService');
      const pdfBytes = await buildDevelopmentChargesPdf({
        erfNumber: resolvedErf,
        suburb: resolvedSuburb,
        zoningCode: resolvedZone,
        erfAreaM2: areaSqm ?? null,
        coordinates: coordinates ?? null,
        developmentCharges: activeResult,
        escalationComparison: activeEscalation,
      });
      const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
      const safeErf = resolvedErf.replace(/[^a-zA-Z0-9_-]/g, '_');
      downloadBlob(blob, `CapeWise-CoCT-DC-Erf-${safeErf}-${activeResult.financialYear.replace('/', '-')}.pdf`);
    } catch (err: unknown) {
      setPdfError(
        err instanceof Error ? err.message : 'Unable to generate Development Charges PDF.',
      );
    } finally {
      setIsExportingPdf(false);
    }
  }, [activeResult, activeEscalation, resolvedErf, resolvedSuburb, resolvedZone, areaSqm, coordinates]);

  const residentialKeys: ResidentialLandUseCategory[] = [
    'single_residential',
    'general_residential',
    'flats',
    'second_third_dwelling',
  ];

  const nonResidentialKeys: NonResidentialLandUseCategory[] = [
    'retail',
    'office',
    'industrial',
    'warehouse',
    'community',
  ];

  return (
    <div className="space-y-6">
      {/* Header & Primary Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-4">
        <div>
          <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
            <Calculator className="w-5 h-5 text-primary-500" aria-hidden />
            Bulk Engineering Services &amp; CoCT Development Charges
          </h2>
          <p className="text-xs text-surface-500 mt-1">
            Erf {resolvedErf} ({resolvedSuburb}) · Zoning {resolvedZone}
            {areaSqm ? ` · ${Math.round(areaSqm).toLocaleString('en-ZA')} m²` : ''} · Schedule{' '}
            <span className="font-mono font-semibold text-fg-primary">
              {activeResult.tariffVersion}
            </span>{' '}
            (Effective {activeResult.effectiveDate})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleServerRecalculate}
            disabled={isSyncing}
            className="min-h-[44px] text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', isSyncing && 'animate-spin')} aria-hidden />
            {isSyncing ? 'Verifying via API...' : 'Verify via API'}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleExportPdf}
            disabled={isExportingPdf}
            className="min-h-[44px] text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden />
            {isExportingPdf ? 'Generating PDF...' : 'Export DC PDF Summary'}
          </Button>
        </div>
      </div>

      {syncError && (
        <div
          role="status"
          className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-state-warning text-xs"
        >
          {syncError}
        </div>
      )}

      {pdfError && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-state-error-border bg-state-error-bg text-state-error text-xs"
        >
          {pdfError}
        </div>
      )}

      {/* Tariff Year & Statutory Exemptions Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-2">
          <label
            htmlFor="parcel-dc-fy-select"
            className="block text-xs font-semibold text-fg-primary"
          >
            CoCT 1 July Tariff Schedule (Financial Year)
          </label>
          <select
            id="parcel-dc-fy-select"
            value={financialYear}
            onChange={(e) => {
              setServerResult(null);
              setServerEscalation(null);
              setFinancialYear(e.target.value as DevelopmentChargeFinancialYear);
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
          >
            {AVAILABLE_DC_FINANCIAL_YEARS.map((fy) => {
              const sched = CoctDevelopmentChargesService.getSchedule(fy);
              return (
                <option key={fy} value={fy}>
                  FY {fy} ({sched.effectiveDate}){sched.isProjected ? ' — Projected' : ''}
                </option>
              );
            })}
          </select>
          <p className="text-xs text-surface-500">
            Policy: {activeResult.policyReference}
          </p>
        </div>

        <div className="lg:col-span-2 p-4 rounded-xl border border-border-default bg-surface-50 space-y-3">
          <span className="block text-xs font-semibold text-fg-primary">
            Statutory Exemptions &amp; Rebates (CoCT DC Policy)
          </span>
          <div className="flex flex-wrap gap-4">
            <label
              htmlFor="parcel-dc-ex-subsidized"
              className="flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated cursor-pointer text-xs text-fg-primary"
            >
              <input
                id="parcel-dc-ex-subsidized"
                type="checkbox"
                checked={subsidizedHousing}
                onChange={(e) => {
                  setServerResult(null);
                  setSubsidizedHousing(e.target.checked);
                }}
                className="h-4 w-4 accent-primary-600"
              />
              <span>Subsidized / BNG Housing (100% Residential)</span>
            </label>

            <label
              htmlFor="parcel-dc-ex-affordable"
              className="flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated cursor-pointer text-xs text-fg-primary"
            >
              <input
                id="parcel-dc-ex-affordable"
                type="checkbox"
                checked={affordableHousing}
                onChange={(e) => {
                  setServerResult(null);
                  setAffordableHousing(e.target.checked);
                }}
                className="h-4 w-4 accent-primary-600"
              />
              <span>Affordable Housing Rebate (50% Residential)</span>
            </label>

            <label
              htmlFor="parcel-dc-ex-ssru"
              className="flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated cursor-pointer text-xs text-fg-primary"
            >
              <input
                id="parcel-dc-ex-ssru"
                type="checkbox"
                checked={ssruExemption}
                onChange={(e) => {
                  setServerResult(null);
                  setSsruExemption(e.target.checked);
                }}
                className="h-4 w-4 accent-primary-600"
              />
              <span>Small-Scale Rental Unit (SSRU) Exemption</span>
            </label>
          </div>
        </div>
      </div>

      {/* Baseline vs Proposed Land-Use Inputs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Residential Units */}
        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              Residential Units (Baseline vs Proposed)
            </h3>
            <Badge variant="outline" className="text-xs font-mono">
              Net +{activeResult.deltaSummary.netAdditionalResidentialUnits} units
            </Badge>
          </div>
          <div className="space-y-2">
            {residentialKeys.map((key) => (
              <div
                key={key}
                className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 text-xs"
              >
                <span className="sm:col-span-6 text-fg-secondary font-medium">
                  {RESIDENTIAL_CATEGORY_LABELS[key]}
                </span>
                <div className="sm:col-span-3">
                  <label htmlFor={`dc-base-${key}`} className="sr-only">
                    Baseline {RESIDENTIAL_CATEGORY_LABELS[key]}
                  </label>
                  <input
                    id={`dc-base-${key}`}
                    type="number"
                    min={0}
                    max={50000}
                    value={baseline[key]}
                    onChange={(e) => updateBaselineField(key, e.target.value)}
                    placeholder="Base"
                    aria-label={`Baseline ${RESIDENTIAL_CATEGORY_LABELS[key]}`}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-border-control bg-elevated font-mono text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor={`dc-prop-${key}`} className="sr-only">
                    Proposed {RESIDENTIAL_CATEGORY_LABELS[key]}
                  </label>
                  <input
                    id={`dc-prop-${key}`}
                    type="number"
                    min={0}
                    max={50000}
                    value={proposed[key]}
                    onChange={(e) => updateProposedField(key, e.target.value)}
                    placeholder="Prop"
                    aria-label={`Proposed ${RESIDENTIAL_CATEGORY_LABELS[key]}`}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-primary-300 bg-elevated font-mono text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-12 text-xs text-surface-500 pt-1">
            <span className="col-span-6">Column key</span>
            <span className="col-span-3">Baseline</span>
            <span className="col-span-3 text-primary-600 font-semibold">Proposed</span>
          </div>
        </div>

        {/* Non-Residential GLA (m²) */}
        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              Non-Residential GLA in m² (Baseline vs Proposed)
            </h3>
            <Badge variant="outline" className="text-xs font-mono">
              Net +{activeResult.deltaSummary.netAdditionalNonResidentialGlaM2.toLocaleString('en-ZA')} m²
            </Badge>
          </div>
          <div className="space-y-2">
            {nonResidentialKeys.map((key) => (
              <div
                key={key}
                className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 text-xs"
              >
                <span className="sm:col-span-6 text-fg-secondary font-medium">
                  {NON_RESIDENTIAL_CATEGORY_LABELS[key]}
                </span>
                <div className="sm:col-span-3">
                  <label htmlFor={`dc-base-${key}`} className="sr-only">
                    Baseline {NON_RESIDENTIAL_CATEGORY_LABELS[key]}
                  </label>
                  <input
                    id={`dc-base-${key}`}
                    type="number"
                    min={0}
                    max={1000000}
                    step={50}
                    value={baseline[key]}
                    onChange={(e) => updateBaselineField(key, e.target.value)}
                    aria-label={`Baseline ${NON_RESIDENTIAL_CATEGORY_LABELS[key]}`}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-border-control bg-elevated font-mono text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor={`dc-prop-${key}`} className="sr-only">
                    Proposed {NON_RESIDENTIAL_CATEGORY_LABELS[key]}
                  </label>
                  <input
                    id={`dc-prop-${key}`}
                    type="number"
                    min={0}
                    max={1000000}
                    step={50}
                    value={proposed[key]}
                    onChange={(e) => updateProposedField(key, e.target.value)}
                    aria-label={`Proposed ${NON_RESIDENTIAL_CATEGORY_LABELS[key]}`}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-primary-300 bg-elevated font-mono text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Headline Totals & Escalation Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-border-default bg-surface-50">
          <span className="text-xs uppercase font-bold text-surface-500 block">
            Gross DC (After Credit)
          </span>
          <div className="text-xl font-bold font-mono text-fg-primary mt-1">
            {formatZar(activeResult.grossChargeZar)}
          </div>
          <span className="text-xs text-surface-500 mt-1 block">Before exemptions</span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-surface-50">
          <span className="text-xs uppercase font-bold text-surface-500 block">
            Exemption Deductions
          </span>
          <div className="text-xl font-bold font-mono text-state-success mt-1">
            - {formatZar(activeResult.totalExemptionDeductionZar)}
          </div>
          <span className="text-xs text-surface-500 mt-1 block">
            {activeResult.exemptions.length} active{' '}
            {activeResult.exemptions.length === 1 ? 'rebate' : 'rebates'}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-primary-300 bg-primary-50/40">
          <span className="text-xs uppercase font-bold text-primary-700 block">
            Net Payable Estimate
          </span>
          <div className="text-xl font-bold font-mono text-primary-700 mt-1">
            {formatZar(activeResult.netPayableZar)}
          </div>
          <span className="text-xs text-surface-500 mt-1 block">
            FY {activeResult.financialYear} ({activeResult.tariffVersion})
          </span>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-surface-50">
          <span className="text-xs uppercase font-bold text-surface-500 flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-state-warning" aria-hidden />
            Next 1 July ({activeEscalation.targetFinancialYear})
          </span>
          <div className="text-xl font-bold font-mono text-fg-primary mt-1">
            {formatZar(activeEscalation.targetNetPayableZar)}
          </div>
          <span className="text-xs text-state-warning font-semibold mt-1 block">
            {activeEscalation.targetFinancialYear !== activeEscalation.baseFinancialYear
              ? `+${formatZar(activeEscalation.increaseZar)} (+${activeEscalation.increasePct}%)`
              : 'Already viewing projected FY'}
          </span>
        </div>
      </div>

      {/* Six-Service Itemized Breakdown Table */}
      <div className="rounded-xl border border-border-default bg-surface-50 overflow-hidden">
        <div className="px-4 py-3 border-b border-border-default flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
            Six-Service Statutory Engineering Breakdown
          </h3>
          {activeResult.deltaSummary.zeroDeltaFloored && (
            <Badge variant="outline" className="text-xs text-state-success border-state-success-border">
              Zero Net Liability (Baseline Covers Proposed)
            </Badge>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">
              City of Cape Town six-service Development Charges itemized breakdown
            </caption>
            <thead>
              <tr className="border-b border-border-default bg-surface-100 text-left text-surface-600">
                <th scope="col" className="px-4 py-2.5 font-semibold">Engineering Service</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">Demand Basis</th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">Proposed</th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">Baseline Credit</th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">Net Charge</th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-right">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {activeResult.services.map((svc) => (
                <tr key={svc.serviceKey} className="hover:bg-surface-100/60">
                  <td className="px-4 py-2.5 font-semibold text-fg-primary">{svc.serviceLabel}</td>
                  <td className="px-4 py-2.5 text-surface-500">{svc.unitBasis}</td>
                  <td className="px-4 py-2.5 font-mono text-right text-fg-secondary">
                    {formatZar(svc.proposedChargeZar)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-right text-state-success">
                    - {formatZar(svc.baselineCreditZar)}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-bold text-right text-fg-primary">
                    {formatZar(svc.netBeforeExemptionsZar)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-right text-surface-500">
                    {svc.shareOfGrossPct.toFixed(1)}%
                  </td>
                </tr>
              ))}

              {activeResult.exemptions.map((ex) => (
                <tr key={ex.code} className="bg-state-success-bg/40">
                  <td colSpan={4} className="px-4 py-2.5 font-semibold text-state-success">
                    {ex.label}{' '}
                    <span className="font-normal text-surface-500">({ex.policyReference})</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-bold text-right text-state-success">
                    - {formatZar(ex.deductionZar)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-surface-500">Rebate</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border-default bg-surface-100 font-bold">
                <td colSpan={4} className="px-4 py-3 text-fg-primary">
                  Estimated Net Payable Development Charges (Excl. VAT)
                </td>
                <td className="px-4 py-3 font-mono text-right text-primary-700 text-sm">
                  {formatZar(activeResult.netPayableZar)}
                </td>
                <td className="px-4 py-3 text-right font-mono text-surface-500">100%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Mandatory MPBL Item 139 Statutory Advisory Disclaimer */}
      <div className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
        <div className="space-y-1">
          <p className="font-bold">Statutory Advisory Notice (MPBL Item 139)</p>
          <p className="leading-relaxed">{activeResult.statutoryDisclaimer}</p>
          <p className="opacity-85">{activeResult.vatTreatmentNote}</p>
        </div>
      </div>
    </div>
  );
};

export default ParcelDevelopmentChargesPanel;
