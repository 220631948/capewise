/**
 * ============================================================
 * FILE: src/components/feasibility/DevelopmentProformaPanel.tsx
 * PURPOSE:
 *   Interactive, lazy-loaded ZAR property development feasibility
 *   proforma panel embedded in SiteAssemblyStudio (4th tab) and
 *   ParcelPlanningTab (lazy sub-view). Allows analysts to adjust
 *   use-mix pricing, construction costs, PT1/PT2 parking relief,
 *   CoCT Development Charges, holding periods, and financing terms
 *   to view live Residual Land Value, Development Margin, Yield-on-Cost,
 *   Equity Multiple, Newton-Raphson IRR, and a 3x3 sensitivity matrix.
 *
 * RESPONSIBILITIES:
 *   - Pre-populate statutory GLA, site area, units, zoning, and
 *     municipal valuation from assembly or single-parcel context
 *   - Render instant-feedback controls for construction cost/m2,
 *     GDV sales/rental rates, PT1/PT2 parking zone, target profit,
 *     holding duration, financing, and editable CoCT DC tariffs
 *   - Display live KPI summary cards, itemized cost stack with PT1/PT2
 *     savings, 3x3 sensitivity matrix, and IC export actions (PDF/CSV/XLSX)
 *   - Always display DOSSIER_STATUTORY_DISCLAIMER and advisory provenance
 *
 * ARCHITECTURE ROLE:
 *   Loaded exclusively via React.lazy() inside SiteAssemblyStudio and
 *   ParcelPlanningTab to preserve strict bundle chunk boundaries.
 *
 * KEY ELEMENTS:
 *   - DevelopmentProformaPanel (named + default export)
 *   - DevelopmentProformaPanelProps
 *
 * DEPENDENCIES:
 *   - @/services/feasibility/developmentFeasibilityEngine
 *   - @/services/proformaExportService (exportAssemblyCsv, exportAssemblyPdf, exportAssemblyXlsx)
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *   - @/utils/formatters (formatZar, formatZarCompact, formatNumberZa)
 *   - @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input:  Site/bulk props + optional AssemblyExportPayload context
 *   Output: Live DevelopmentFeasibilityResult + PDF/CSV/XLSX downloads
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial embedded ZAR RLV & IRR proforma panel.
 *
 * AI AGENT NOTES:
 *   - Use semantic Tailwind v4 tokens only (surface-*, primary-*, state-*, fg-primary, border-default).
 *   - Always delegate ZAR and numeric formatting to @/utils/formatters.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Car,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  createDefaultFeasibilityInput,
  DevelopmentFeasibilityEngine,
  type CoctDevelopmentChargeClassId,
  type DevelopmentFeasibilityInput,
  type DevelopmentFeasibilityResult,
  type GdvValuationMode,
  type TargetProfitMode,
} from '@/services/feasibility/developmentFeasibilityEngine';
import type { ParkingZone } from '@/services/permitwise/OpportunityScoringService';
import {
  exportAssemblyCsv,
  exportAssemblyPdf,
  exportAssemblyXlsx,
  type AssemblyExportPayload,
} from '@/services/proformaExportService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import { formatNumberZa, formatZar, formatZarCompact } from '@/utils/formatters';
import { useToast } from '@/components/ui/useToast';

export interface DevelopmentProformaPanelProps {
  /** Combined or single-parcel land area in m2. */
  siteAreaSqm: number;
  /** Permissible / proposed GLA in m2. */
  permissibleGlaSqm: number;
  /** Optional existing As-Is GLA in m2 (for incremental DC calculation). */
  existingGlaSqm?: number;
  /** Target or current zoning code (e.g. MU2, GR4, SR1). */
  zoningCode: string;
  /** Estimated residential units from bulk envelope. */
  estimatedUnits?: number;
  /** Existing municipal valuation (ZAR) used for coctFY2025() holding rates. */
  existingMunicipalValuationZar: number;
  /** Optional context label (e.g. "Erf 1029 — Claremont" or "3 Assembled Erven"). */
  contextLabel?: string;
  /** Optional export payload base (excluding feasibility, which is injected automatically). */
  exportPayloadBase?: Omit<AssemblyExportPayload, 'feasibility'> | null;
  /** Optional callback notifying parent whenever the evaluated proforma changes. */
  onResultChange?: (result: DevelopmentFeasibilityResult) => void;
}

const INPUT_CLASS =
  'w-full min-h-[36px] rounded-lg bg-surface-50 border border-border-control px-2.5 py-1.5 text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-primary-500';

const SELECT_CLASS =
  'w-full min-h-[36px] rounded-lg bg-surface-50 border border-border-control px-2.5 py-1.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-primary-500';

export const DevelopmentProformaPanel: React.FC<DevelopmentProformaPanelProps> = ({
  siteAreaSqm,
  permissibleGlaSqm,
  existingGlaSqm = 0,
  zoningCode,
  estimatedUnits,
  existingMunicipalValuationZar,
  contextLabel,
  exportPayloadBase = null,
  onResultChange,
}) => {
  const idPrefix = useId();
  const { toast } = useToast();

  const [inputs, setInputs] = useState<DevelopmentFeasibilityInput>(() =>
    createDefaultFeasibilityInput({
      siteAreaSqm,
      permissibleGlaSqm,
      existingGlaSqm,
      zoningCode,
      estimatedUnits,
      existingMunicipalValuationZar,
    })
  );

  const [showDcEditor, setShowDcEditor] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'xlsx' | null>(null);

  // Sync structural parcel/bulk changes from parent without resetting user financial tweaks
  useEffect(() => {
    setInputs((prev) => ({
      ...prev,
      siteAreaSqm: Math.max(0, siteAreaSqm),
      permissibleGlaSqm: Math.max(0, permissibleGlaSqm),
      existingGlaSqm: Math.max(0, existingGlaSqm),
      zoningCode: zoningCode || prev.zoningCode,
      estimatedUnits: estimatedUnits ?? prev.estimatedUnits,
      existingMunicipalValuationZar: Math.max(0, existingMunicipalValuationZar),
    }));
  }, [
    siteAreaSqm,
    permissibleGlaSqm,
    existingGlaSqm,
    zoningCode,
    estimatedUnits,
    existingMunicipalValuationZar,
  ]);

  const result = useMemo(() => DevelopmentFeasibilityEngine.evaluate(inputs), [inputs]);

  useEffect(() => {
    onResultChange?.(result);
  }, [result, onResultChange]);

  const updateNumericField = (
    field: keyof DevelopmentFeasibilityInput,
    rawValue: string,
    allowNull: boolean = false
  ) => {
    if (allowNull && rawValue.trim() === '') {
      setInputs((prev) => ({ ...prev, [field]: null }));
      return;
    }
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    setInputs((prev) => ({ ...prev, [field]: Math.max(0, parsed) }));
  };

  const updateUseMixRate = (
    index: number,
    field: 'salesRatePerSqmZar' | 'monthlyRentalPerSqmZar' | 'allocationPercent',
    rawValue: string
  ) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    setInputs((prev) => ({
      ...prev,
      useMix: prev.useMix.map((item, idx) =>
        idx === index ? { ...item, [field]: Math.max(0, parsed) } : item
      ),
    }));
  };

  const updateDcTariff = (classId: CoctDevelopmentChargeClassId, rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    setInputs((prev) => {
      const currentSchedule = prev.dcSchedule;
      if (!currentSchedule) return prev;
      return {
        ...prev,
        dcSchedule: {
          ...currentSchedule,
          classes: currentSchedule.classes.map((cls) =>
            cls.classId === classId ? { ...cls, ratePerSqmZar: Math.max(0, parsed) } : cls
          ),
        },
      };
    });
  };

  const handleResetDefaults = () => {
    setInputs(
      createDefaultFeasibilityInput({
        siteAreaSqm,
        permissibleGlaSqm,
        existingGlaSqm,
        zoningCode,
        estimatedUnits,
        existingMunicipalValuationZar,
      })
    );
  };

  const buildFullExportPayload = (): AssemblyExportPayload | null => {
    if (!exportPayloadBase) return null;
    return {
      ...exportPayloadBase,
      feasibility: result,
    };
  };

  const handleExportCsv = () => {
    const payload = buildFullExportPayload();
    if (!payload) return;
    try {
      const filename = exportAssemblyCsv(payload);
      toast({
        title: 'Proforma CSV Exported',
        description: `Downloaded ${filename} with cost stack, RLV, IRR, and 3x3 sensitivity matrix.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'CSV Export Failed',
        description: err instanceof Error ? err.message : 'Unable to export proforma CSV.',
        variant: 'destructive',
      });
    }
  };

  const handleExportPdf = async () => {
    const payload = buildFullExportPayload();
    if (!payload) return;
    setExportingFormat('pdf');
    try {
      const filename = await exportAssemblyPdf(payload);
      toast({
        title: 'IC PDF Dossier Downloaded',
        description: `Saved ${filename} with RLV, cost stack, CoCT DCs, and sensitivity grid.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description: err instanceof Error ? err.message : 'Unable to build proforma PDF.',
        variant: 'destructive',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExportXlsx = async () => {
    const payload = buildFullExportPayload();
    if (!payload) return;
    setExportingFormat('xlsx');
    try {
      const filename = await exportAssemblyXlsx(payload);
      toast({
        title: 'XLSX Workbook Downloaded',
        description: `Saved ${filename} (4 sheets: Summary, Cost Stack & DCs, Sensitivity, Parcels).`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'XLSX Export Failed',
        description: err instanceof Error ? err.message : 'Unable to generate XLSX workbook.',
        variant: 'destructive',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const { metrics, costStack, parkingRelief, developmentCharges, sensitivity } = result;
  const rlvIsPositive = metrics.residualLandValueZar > 0;

  return (
    <div className="space-y-4 text-fg-primary" data-testid="development-proforma-panel">
      {/* Header Banner */}
      <div className="p-3.5 rounded-xl bg-surface-100/90 border border-border-default flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Calculator className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              ZAR Development Proforma
            </h3>
          </div>
          <p className="text-[11px] text-surface-500 mt-0.5 truncate">
            {contextLabel || `${zoningCode} Envelope`} •{' '}
            {formatNumberZa(Math.round(inputs.siteAreaSqm))} m² site •{' '}
            {formatNumberZa(Math.round(inputs.permissibleGlaSqm))} m² GLA
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetDefaults}
          className="shrink-0 min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface-200 hover:bg-surface-300 text-surface-700 transition-colors"
        >
          Reset Defaults
        </button>
      </div>

      {/* Primary KPI Summary Grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <div
          className={`p-3 rounded-xl border ${
            rlvIsPositive
              ? 'bg-surface-100/90 border-border-default'
              : 'bg-state-warning-bg border-state-warning/40'
          }`}
        >
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Residual Land Value (RLV)
          </span>
          <div
            className={`text-base font-extrabold font-mono mt-0.5 ${
              rlvIsPositive ? 'text-fg-primary' : 'text-state-warning'
            }`}
            data-testid="proforma-rlv-value"
          >
            {formatZarCompact(metrics.residualLandValueZar)}
          </div>
          <p className="text-[11px] text-surface-500 font-mono mt-0.5">
            {formatZar(metrics.residualLandValuePerSqmZar, { spaceAfterSymbol: true })}/m² land
          </p>
        </div>

        <div className="p-3 rounded-xl bg-surface-100/90 border border-border-default">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Gross Development Value
          </span>
          <div className="text-base font-extrabold font-mono text-fg-primary mt-0.5">
            {formatZarCompact(metrics.grossDevelopmentValueZar)}
          </div>
          <p className="text-[11px] text-surface-500 font-mono mt-0.5">
            {formatZar(metrics.blendedGdvRatePerSqmZar, { spaceAfterSymbol: true })}/m² blended
          </p>
        </div>

        <div className="p-3 rounded-xl bg-surface-100/90 border border-border-default">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Dev Margin / RoC
          </span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span
              className={`text-base font-extrabold font-mono ${
                metrics.developmentMarginPercent >= inputs.targetProfitPercent
                  ? 'text-state-success'
                  : 'text-state-warning'
              }`}
            >
              {metrics.developmentMarginPercent.toFixed(1)}%
            </span>
            <span className="text-[11px] font-mono text-surface-500">
              ({metrics.returnOnCostPercent.toFixed(1)}% RoC)
            </span>
          </div>
          <p className="text-[11px] text-surface-500 mt-0.5">
            YoC: <span className="font-mono font-semibold">{metrics.yieldOnCostPercent.toFixed(2)}%</span>
          </p>
        </div>

        <div className="p-3 rounded-xl bg-surface-100/90 border border-border-default">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Annualized IRR / Equity
          </span>
          <div className="flex items-baseline gap-1.5 mt-0.5" data-testid="proforma-irr-value">
            <span className="text-base font-extrabold font-mono text-primary-600 dark:text-primary-400">
              {metrics.annualizedIrrPercent !== null
                ? `${metrics.annualizedIrrPercent.toFixed(1)}%`
                : 'N/A'}
            </span>
            <span className="text-[11px] font-mono text-surface-500">
              {metrics.equityMultiple !== null ? `${metrics.equityMultiple.toFixed(2)}x` : '—'}
            </span>
          </div>
          <p className="text-[11px] text-surface-500 mt-0.5">
            Equity: <span className="font-mono">{formatZarCompact(metrics.equityInvestedZar)}</span>
          </p>
        </div>
      </div>

      {!rlvIsPositive && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-state-warning-bg border border-state-warning/40 flex items-start gap-2 text-xs text-state-warning"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Residual Land Value is negative at current cost and target profit assumptions. Reduce
            construction capex, leverage PT1/PT2 parking relief, or adjust target margin.
          </span>
        </div>
      )}

      {/* Core Assumption Controls */}
      <div className="p-3.5 rounded-xl bg-surface-100/70 border border-border-default space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
            Development Assumptions
          </h4>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300">
            Live ZAR Model
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor={`${idPrefix}-const-cost`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Construction Cost (R/m²)
            </label>
            <input
              id={`${idPrefix}-const-cost`}
              type="number"
              min={0}
              step={500}
              value={inputs.constructionCostPerSqmZar}
              onChange={(e) => updateNumericField('constructionCostPerSqmZar', e.target.value)}
              placeholder="18500"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-target-profit`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Target Profit (%)
            </label>
            <input
              id={`${idPrefix}-target-profit`}
              type="number"
              min={0}
              max={60}
              step={0.5}
              value={inputs.targetProfitPercent}
              onChange={(e) => updateNumericField('targetProfitPercent', e.target.value)}
              placeholder="20"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-profit-mode`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Target Profit Basis
            </label>
            <select
              id={`${idPrefix}-profit-mode`}
              value={inputs.targetProfitMode}
              onChange={(e) =>
                setInputs((prev) => ({
                  ...prev,
                  targetProfitMode: e.target.value as TargetProfitMode,
                }))
              }
              className={SELECT_CLASS}
            >
              <option value="margin_on_gdv">Margin on GDV</option>
              <option value="profit_on_cost">Profit on Cost (RoC)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-valuation-mode`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              GDV Valuation Basis
            </label>
            <select
              id={`${idPrefix}-valuation-mode`}
              value={inputs.valuationMode}
              onChange={(e) =>
                setInputs((prev) => ({
                  ...prev,
                  valuationMode: e.target.value as GdvValuationMode,
                }))
              }
              className={SELECT_CLASS}
            >
              <option value="sales">Sales Rate (R/m²)</option>
              <option value="rental_income">Capitalized Rental (NOI/Cap)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-parking-zone`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              PT Parking Zone (DMS)
            </label>
            <select
              id={`${idPrefix}-parking-zone`}
              value={inputs.parkingZone}
              onChange={(e) =>
                setInputs((prev) => ({
                  ...prev,
                  parkingZone: e.target.value as ParkingZone,
                }))
              }
              className={SELECT_CLASS}
            >
              <option value="STANDARD">Standard (No PT Relief)</option>
              <option value="PT1">PT1 Zone (Reduced Ratio)</option>
              <option value="PT2">PT2 Zone (0 Bay Exemption)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-bay-cost`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Parking Capex (R/bay)
            </label>
            <input
              id={`${idPrefix}-bay-cost`}
              type="number"
              min={0}
              step={10000}
              value={inputs.parkingBayCostZar}
              onChange={(e) => updateNumericField('parkingBayCostZar', e.target.value)}
              placeholder="240000"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-build-months`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Construction (Months)
            </label>
            <input
              id={`${idPrefix}-build-months`}
              type="number"
              min={1}
              max={60}
              step={1}
              value={inputs.constructionMonths}
              onChange={(e) => updateNumericField('constructionMonths', e.target.value)}
              placeholder="18"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-precon-months`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Holding / Approval (Mo)
            </label>
            <input
              id={`${idPrefix}-precon-months`}
              type="number"
              min={0}
              max={48}
              step={1}
              value={inputs.preConstructionMonths}
              onChange={(e) => updateNumericField('preConstructionMonths', e.target.value)}
              placeholder="6"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-ltv`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Debt LTV (%)
            </label>
            <input
              id={`${idPrefix}-ltv`}
              type="number"
              min={0}
              max={90}
              step={5}
              value={inputs.debtLtvPercent}
              onChange={(e) => updateNumericField('debtLtvPercent', e.target.value)}
              placeholder="65"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-interest`}
              className="block text-[11px] font-semibold text-surface-600 mb-1"
            >
              Debt Rate (% p.a.)
            </label>
            <input
              id={`${idPrefix}-interest`}
              type="number"
              min={0}
              max={30}
              step={0.25}
              value={inputs.debtInterestRatePercent}
              onChange={(e) => updateNumericField('debtInterestRatePercent', e.target.value)}
              placeholder="11.75"
              className={INPUT_CLASS}
            />
          </div>
        </div>

        {/* Editable Use-Mix Pricing */}
        <div className="pt-2.5 border-t border-border-default space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-surface-600">
              Use-Mix {inputs.valuationMode === 'sales' ? 'Sales Rates (R/m²)' : 'Monthly Rentals (R/m²/mo)'}
            </span>
            <span className="text-[10px] text-surface-500">Editable GDV driver</span>
          </div>
          {inputs.useMix.map((mix, idx) => (
            <div key={mix.category} className="grid grid-cols-12 gap-2 items-center">
              <span className="col-span-5 text-[11px] font-medium text-fg-primary truncate">
                {mix.category}
              </span>
              <div className="col-span-3">
                <label className="sr-only" htmlFor={`${idPrefix}-mix-alloc-${idx}`}>
                  {mix.category} allocation percent
                </label>
                <input
                  id={`${idPrefix}-mix-alloc-${idx}`}
                  type="number"
                  min={0}
                  max={100}
                  value={mix.allocationPercent}
                  onChange={(e) => updateUseMixRate(idx, 'allocationPercent', e.target.value)}
                  placeholder="%"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="col-span-4">
                <label className="sr-only" htmlFor={`${idPrefix}-mix-rate-${idx}`}>
                  {mix.category}{' '}
                  {inputs.valuationMode === 'sales' ? 'sales rate per sqm' : 'monthly rental per sqm'}
                </label>
                <input
                  id={`${idPrefix}-mix-rate-${idx}`}
                  type="number"
                  min={0}
                  step={inputs.valuationMode === 'sales' ? 500 : 10}
                  value={
                    inputs.valuationMode === 'sales'
                      ? mix.salesRatePerSqmZar
                      : mix.monthlyRentalPerSqmZar
                  }
                  onChange={(e) =>
                    updateUseMixRate(
                      idx,
                      inputs.valuationMode === 'sales'
                        ? 'salesRatePerSqmZar'
                        : 'monthlyRentalPerSqmZar',
                      e.target.value
                    )
                  }
                  placeholder={inputs.valuationMode === 'sales' ? '35000' : '235'}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* PT1 / PT2 Parking Capex Relief Callout */}
      <div className="p-3 rounded-xl bg-surface-100/80 border border-border-default flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <Car className="w-4 h-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-fg-primary">
              {parkingRelief.parkingZone} Parking Capex:{' '}
              {formatZar(parkingRelief.effectiveParkingCapexZar, { spaceAfterSymbol: true })}
            </div>
            <p className="text-[11px] text-surface-500 mt-0.5">
              {parkingRelief.effectiveBayRequirement} effective bays vs{' '}
              {parkingRelief.standardBayRequirement} standard ({parkingRelief.baysSaved} bays saved)
            </p>
          </div>
        </div>
        {parkingRelief.parkingReliefSavingsZar > 0 && (
          <span className="shrink-0 text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-state-success-bg text-state-success">
            Saves {formatZarCompact(parkingRelief.parkingReliefSavingsZar)}
          </span>
        )}
      </div>

      {/* Itemized Cost Stack Table */}
      <div className="p-3.5 rounded-xl bg-surface-100/70 border border-border-default space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-600">
            Development Cost Stack (ZAR)
          </h4>
          <span className="text-[11px] font-mono font-semibold text-surface-500">
            {costStack.totalHoldingMonths} mo cycle
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">Development cost stack breakdown in South African Rand</caption>
            <thead>
              <tr className="border-b border-border-default text-[10px] uppercase tracking-wider text-surface-500">
                <th scope="col" className="text-left py-1.5 font-semibold">Line Item</th>
                <th scope="col" className="text-right py-1.5 font-semibold">Amount (ZAR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/60">
              <tr>
                <td className="py-1.5 text-surface-700">Base Construction Capex</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.baseConstructionCapexZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">Parking Capex ({parkingRelief.parkingZone})</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.parkingCapexZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">Professional Fees ({inputs.professionalFeesPercent}%)</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.professionalFeesZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">Escalation &amp; Contingency</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.escalationZar + costStack.contingencyZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">
                  CoCT Development Charges
                  <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-surface-200 text-surface-600 font-semibold">
                    Advisory
                  </span>
                </td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.coctDevelopmentChargesZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">
                  Holding Municipal Rates ({costStack.totalHoldingMonths} mo)
                </td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.holdingMunicipalRatesZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">Marketing &amp; Sales ({inputs.marketingSalesPercent}%)</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.marketingAndSalesZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-surface-700">Finance Interest ({inputs.debtLtvPercent}% LTV)</td>
                <td className="py-1.5 text-right font-mono">{formatZar(costStack.financeInterestZar, { spaceAfterSymbol: true })}</td>
              </tr>
              <tr className="font-bold bg-surface-200/40">
                <td className="py-2 text-fg-primary">Total Non-Land Development Cost</td>
                <td className="py-2 text-right font-mono text-fg-primary">
                  {formatZar(costStack.totalNonLandDevelopmentCostZar, { spaceAfterSymbol: true })}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Collapsible Editable CoCT Development Charges Schedule */}
        <div className="pt-2 border-t border-border-default">
          <button
            type="button"
            onClick={() => setShowDcEditor((prev) => !prev)}
            className="w-full min-h-[32px] flex items-center justify-between text-[11px] font-semibold text-primary-600 dark:text-primary-400 hover:underline"
          >
            <span>
              Edit CoCT Development Charge Tariffs ({developmentCharges.version})
            </span>
            {showDcEditor ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          {showDcEditor && (
            <div className="mt-2.5 space-y-2">
              <p className="text-[10px] text-surface-500">
                {developmentCharges.effectivePeriod} • {developmentCharges.provenance}. Chargeable
                incremental GLA: {formatNumberZa(Math.round(developmentCharges.chargeableGlaSqm))} m².
              </p>
              <div className="grid grid-cols-2 gap-2">
                {developmentCharges.breakdown.map((item) => (
                  <div key={item.classId}>
                    <label
                      htmlFor={`${idPrefix}-dc-${item.classId}`}
                      className="block text-[10px] font-semibold text-surface-600 mb-0.5 truncate"
                    >
                      {item.label} (R/m²)
                    </label>
                    <input
                      id={`${idPrefix}-dc-${item.classId}`}
                      type="number"
                      min={0}
                      step={5}
                      value={item.ratePerSqmZar}
                      onChange={(e) => updateDcTariff(item.classId, e.target.value)}
                      placeholder="0"
                      className={INPUT_CLASS}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3x3 Sensitivity Matrix */}
      <div className="p-3.5 rounded-xl bg-surface-100/70 border border-border-default space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
            3×3 Sensitivity Matrix (RLV &amp; IRR)
          </h4>
          <span className="text-[10px] text-surface-500">Cost Shock vs GDV Shock</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse" data-testid="proforma-sensitivity-table">
            <caption className="sr-only">
              3 by 3 sensitivity matrix of Residual Land Value and IRR across construction cost and GDV shocks
            </caption>
            <thead>
              <tr className="border-b border-border-default text-[10px] text-surface-500">
                <th scope="col" className="text-left py-1.5 pr-2 font-semibold">
                  Cost \ GDV
                </th>
                {sensitivity.gdvShocksPercent.map((gdvShock) => (
                  <th key={gdvShock} scope="col" className="text-right py-1.5 px-1.5 font-semibold">
                    {gdvShock === 0 ? 'Base GDV' : `${gdvShock > 0 ? '+' : ''}${gdvShock}% GDV`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/60">
              {sensitivity.costShocksPercent.map((costShock) => (
                <tr key={costShock}>
                  <th scope="row" className="text-left py-2 pr-2 font-semibold text-surface-600">
                    {costShock === 0 ? 'Base Cost' : `${costShock > 0 ? '+' : ''}${costShock}% Cost`}
                  </th>
                  {sensitivity.gdvShocksPercent.map((gdvShock) => {
                    const cell = sensitivity.cells.find(
                      (c) => c.costShockPercent === costShock && c.gdvShockPercent === gdvShock
                    );
                    const isBase = costShock === 0 && gdvShock === 0;
                    const isPositive = (cell?.residualLandValueZar ?? 0) > 0;
                    return (
                      <td
                        key={`${costShock}-${gdvShock}`}
                        className={`text-right py-2 px-1.5 font-mono rounded ${
                          isBase ? 'bg-primary-50 dark:bg-primary-950/50 font-bold' : ''
                        }`}
                      >
                        <div className={isPositive ? 'text-fg-primary' : 'text-state-warning'}>
                          {cell ? formatZarCompact(cell.residualLandValueZar) : '—'}
                        </div>
                        <div className="text-[10px] text-surface-500">
                          {cell?.annualizedIrrPercent !== null && cell?.annualizedIrrPercent !== undefined
                            ? `${cell.annualizedIrrPercent.toFixed(1)}% IRR`
                            : 'N/A'}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* IC Export Action Bar (when export context is provided) */}
      {exportPayloadBase && (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exportingFormat !== null}
            className="min-h-[36px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold bg-surface-200 hover:bg-surface-300 text-fg-primary transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportXlsx}
            disabled={exportingFormat !== null}
            className="min-h-[36px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold bg-surface-200 hover:bg-surface-300 text-fg-primary transition-colors disabled:opacity-50"
          >
            {exportingFormat === 'xlsx' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{exportingFormat === 'xlsx' ? 'XLSX…' : 'XLSX'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingFormat !== null}
            className="min-h-[36px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold bg-primary-500 hover:bg-primary-600 text-surface-50 transition-colors disabled:opacity-50"
          >
            {exportingFormat === 'pdf' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{exportingFormat === 'pdf' ? 'PDF…' : 'IC PDF'}</span>
          </button>
        </div>
      )}

      {/* Mandatory Statutory Advisory Disclaimer */}
      <div className="p-3 rounded-xl bg-surface-100/80 border border-border-default flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-[10px] leading-relaxed text-surface-500" data-testid="proforma-disclaimer">
          {DOSSIER_STATUTORY_DISCLAIMER}
        </p>
      </div>
    </div>
  );
};

export default DevelopmentProformaPanel;
