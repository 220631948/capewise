/**
 * ============================================================
 * FILE: src/components/map/assembly/ProformaPanel.tsx
 * PURPOSE:
 *   Interactive development proforma input and return summary panel for
 *   SiteAssemblyStudio. Models land acquisition cost, construction cost/m²,
 *   professional fees %, CoCT development charges, contingency %, finance
 *   carry %, and sales rate/m² to compute GDV, Total Development Cost,
 *   Net Profit, Profit on Cost %, Profit on GDV %, and Residual Land Value.
 *
 * RESPONSIBILITIES:
 *   - Provide accessible numeric controls for all 7 proforma inputs
 *   - Display computed cost breakdown and key return metrics
 *   - Adhere strictly to semantic Tailwind tokens and border-border-control
 *
 * ARCHITECTURE ROLE:
 *   Presentational financial modeling panel mounted inside SiteAssemblyStudio.
 *
 * KEY ELEMENTS:
 *   - ProformaPanel
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/types/siteAssembly
 *
 * DATA FLOW:
 *   Input:  inputs (DevelopmentProformaInputs), summary (DevelopmentProformaSummary),
 *           onChange, onResetDefaults
 *   Output: Updated proforma inputs via onChange callback
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Site Assembly Studio financial proforma modeling.
 * ============================================================
 */

import React from 'react';
import { Calculator, RotateCcw } from 'lucide-react';
import type {
  DevelopmentProformaInputs,
  DevelopmentProformaSummary,
} from '@/types/siteAssembly';

export interface ProformaPanelProps {
  inputs: DevelopmentProformaInputs;
  summary: DevelopmentProformaSummary;
  onChange: (next: DevelopmentProformaInputs) => void;
  onResetDefaults: () => void;
}

function formatMillions(valueZar: number): string {
  const absM = Math.abs(valueZar) / 1_000_000;
  const sign = valueZar < 0 ? '-' : '';
  return `${sign}R${absM.toFixed(2)}M`;
}

export const ProformaPanel: React.FC<ProformaPanelProps> = ({
  inputs,
  summary,
  onChange,
  onResetDefaults,
}) => {
  const updateField = (field: keyof DevelopmentProformaInputs, raw: string) => {
    const parsed = Number(raw);
    onChange({
      ...inputs,
      [field]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
    });
  };

  const isProfitable = summary.netProfitZar >= 0;

  return (
    <section
      aria-label="Development financial proforma"
      className="p-4 bg-surface-100/60 rounded-xl border border-surface-200 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Calculator className="w-4 h-4 text-primary-500" aria-hidden="true" />
          <h4 className="text-xs font-bold text-surface-800">Development Proforma</h4>
        </div>
        <button
          type="button"
          onClick={onResetDefaults}
          className="inline-flex items-center gap-1 px-2 py-1 min-h-[26px] rounded-md text-[11px] font-semibold bg-surface-200/80 hover:bg-surface-200 text-surface-700 transition-colors"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>

      {/* Return Summary Grid */}
      <div className="grid grid-cols-2 gap-2">
        <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Gross Dev Value (GDV)
          </span>
          <div className="text-sm font-bold text-surface-900 mt-0.5">
            {formatMillions(summary.grossDevelopmentValueZar)}
          </div>
          <span className="text-[10px] text-surface-500">
            R{summary.inputs.salesRatePerSqmZar.toLocaleString()}/m²
          </span>
        </div>

        <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Total Dev Cost
          </span>
          <div className="text-sm font-bold text-surface-900 mt-0.5">
            {formatMillions(summary.totalDevelopmentCostZar)}
          </div>
          <span className="text-[10px] text-surface-500">
            Build {formatMillions(summary.constructionCostZar)}
          </span>
        </div>

        <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Net Profit
          </span>
          <div
            className={`text-sm font-bold mt-0.5 ${
              isProfitable ? 'text-state-success' : 'text-state-error'
            }`}
          >
            {formatMillions(summary.netProfitZar)}
          </div>
          <span className="text-[10px] text-surface-500">
            {summary.profitOnCostPercent.toFixed(1)}% PoC • {summary.profitOnGdvPercent.toFixed(1)}% PoGDV
          </span>
        </div>

        <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
            Residual Land Value
          </span>
          <div
            className={`text-sm font-bold mt-0.5 ${
              summary.residualLandValueZar >= 0 ? 'text-primary-600 dark:text-primary-400' : 'text-state-error'
            }`}
          >
            {formatMillions(summary.residualLandValueZar)}
          </div>
          <span className="text-[10px] text-surface-500">
            At {summary.inputs.targetProfitOnCostPercent ?? 20}% target PoC
          </span>
        </div>
      </div>

      {/* Proforma Inputs */}
      <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-surface-200">
        <div className="space-y-1">
          <label htmlFor="pf-land-cost" className="block text-[11px] font-medium text-surface-600">
            Land Acquisition (ZAR)
          </label>
          <input
            id="pf-land-cost"
            type="number"
            min={0}
            step={100000}
            value={inputs.landAcquisitionCostZar}
            onChange={(e) => updateField('landAcquisitionCostZar', e.target.value)}
            placeholder="0"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pf-build-rate" className="block text-[11px] font-medium text-surface-600">
            Construction (ZAR/m²)
          </label>
          <input
            id="pf-build-rate"
            type="number"
            min={0}
            step={500}
            value={inputs.constructionCostPerSqmZar}
            onChange={(e) => updateField('constructionCostPerSqmZar', e.target.value)}
            placeholder="19500"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pf-sales-rate" className="block text-[11px] font-medium text-surface-600">
            Sales Rate (ZAR/m²)
          </label>
          <input
            id="pf-sales-rate"
            type="number"
            min={0}
            step={500}
            value={inputs.salesRatePerSqmZar}
            onChange={(e) => updateField('salesRatePerSqmZar', e.target.value)}
            placeholder="28500"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pf-dc-charges" className="block text-[11px] font-medium text-surface-600">
            CoCT Dev Charges (ZAR)
          </label>
          <input
            id="pf-dc-charges"
            type="number"
            min={0}
            step={50000}
            value={inputs.coctDevelopmentChargesZar}
            onChange={(e) => updateField('coctDevelopmentChargesZar', e.target.value)}
            placeholder="0"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pf-prof-fees" className="block text-[11px] font-medium text-surface-600">
            Prof. Fees (%)
          </label>
          <input
            id="pf-prof-fees"
            type="number"
            min={0}
            max={50}
            step={0.5}
            value={inputs.professionalFeesPercent}
            onChange={(e) => updateField('professionalFeesPercent', e.target.value)}
            placeholder="12"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pf-contingency" className="block text-[11px] font-medium text-surface-600">
            Contingency (%)
          </label>
          <input
            id="pf-contingency"
            type="number"
            min={0}
            max={50}
            step={0.5}
            value={inputs.contingencyPercent}
            onChange={(e) => updateField('contingencyPercent', e.target.value)}
            placeholder="5"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>

        <div className="space-y-1 col-span-2">
          <label htmlFor="pf-finance-carry" className="block text-[11px] font-medium text-surface-600">
            Finance Carry (%)
          </label>
          <input
            id="pf-finance-carry"
            type="number"
            min={0}
            max={50}
            step={0.5}
            value={inputs.financeCarryPercent}
            onChange={(e) => updateField('financeCarryPercent', e.target.value)}
            placeholder="8"
            className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring"
          />
        </div>
      </div>
    </section>
  );
};
