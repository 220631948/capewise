/**
 * ============================================================
 * FILE: src/components/property/TariffEstimator.tsx
 * PURPOSE:
 *   City of Cape Town municipal rates and utility tariff estimation
 *   calculator for CapeWise property due diligence.
 *   Calculates property rates based on coctFY2025() statutory rate-in-the-rand,
 *   residential rebates, and versioned municipal utility tariffs (water,
 *   sanitation, refuse, electricity).
 *
 * RESPONSIBILITIES:
 *   - Delegate FY2025 rates/rebates to SpatialComputationService.coctFY2025
 *       (canonical bands, R300,000 residential exclusion).
 *   - Estimate water & sanitation volumetric steps per CoCT 2024/2025 tariff book.
 *   - Estimate domestic refuse removal (240L standard bin).
 *   - Estimate electricity step 1 / step 2 domestic consumption.
 *   - Display mandatory non-authoritative ESTIMATE disclaimer.
 *   - Provide interactive consumption sliders.
 *   - Display VAT reconciliation (ex-VAT + incl-VAT) with discrepancy flag.
 *
 * ARCHITECTURE ROLE:
 *   Exported but currently unmounted (no importer at 2026-10-28). Statutory
 *   rates are canonical FY2025; local utility constants remain FY2024/25.
 *
 * KEY ELEMENTS:
 *   - TariffEstimator (main exported component)
 *   - reconcileVat() — D-25 ex-VAT / incl-VAT reconciliation helper
 *   - COCT_TARIFF_CONFIG imported from the dated coctUtilityTariffs module
 *
 * DEPENDENCIES:
 *   - SpatialComputationService.coctFY2025 (canonical statutory bands)
 *   - ./coctUtilityTariffs (FY2024/2025 utility constants)
 *   - lucide-react icons, @/lib/utils cn
 *
 * DATA FLOW:
 *   Input:  valuationZar, erfNumber, category, optional publishedInclVatZar prop
 *   Output: rendered monthly ex-VAT / incl-VAT estimate with rebate disclosure
 *
 * CHANGE NOTES:
 *   - Rebate footer reads coctFY2025().exemptValueZar, never a hardcoded figure.
 *   - A VAT discrepancy can only exist when a published bill total is supplied;
 *     the component never overwrites that published figure.
 *   - Electricity constants moved to coctUtilityTariffs.ts (PBI-044).
 *
 * AI AGENT NOTES:
 *   - Never reintroduce rate factors, rebate amounts or VAT math here.
 *   - Keep the ESTIMATE label; this is not a municipal billing authority.
 *   - Surface is unmounted; adding a prop breaks no caller at 2026-10-29.
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { Calculator, Droplets, Zap, Trash2, Home, AlertTriangle, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { COCT_TARIFF_CONFIG } from './coctUtilityTariffs';

export interface TariffEstimatorProps {
  valuationZar?: number;
  erfNumber?: string;
  category?: 'residential' | 'commercial' | 'industrial';
  /** VAT-inclusive total printed on an actual municipal bill, if the user has one. Never overwritten. */
  publishedInclVatZar?: number;
  className?: string;
}

export interface VatReconciliation {
  exVatZar: number;
  computedInclVatZar: number;
  publishedInclVatZar: number | null;
  discrepancyZar: number;
  hasDiscrepancy: boolean;
}

/**
 * D-25 VAT reconciliation: 15% is the only lawful SA VAT rate, so the computed
 * incl-VAT figure is mechanical. A discrepancy exists only when a *published*
 * bill total is supplied and does not equal ex-VAT × 1.15.
 */
export function reconcileVat(exVatZar: number, publishedInclVatZar?: number): VatReconciliation {
  const computedInclVatZar = Math.round(exVatZar * 1.15 * 100) / 100;
  const published = typeof publishedInclVatZar === 'number' ? publishedInclVatZar : null;
  const discrepancyZar =
    published === null ? 0 : Math.round((published - computedInclVatZar) * 100) / 100;
  return {
    exVatZar,
    computedInclVatZar,
    publishedInclVatZar: published,
    discrepancyZar,
    hasDiscrepancy: Math.abs(discrepancyZar) > 0.01,
  };
}

export const TariffEstimator: React.FC<TariffEstimatorProps> = ({
  valuationZar = 1450000,
  erfNumber = '1029',
  category = 'residential',
  publishedInclVatZar,
  className,
}) => {
  const [val, setVal] = useState<number>(valuationZar);
  const [waterKl, setWaterKl] = useState<number>(12); // Average 4-person household kl/month
  const [electricityKwh, setElectricityKwh] = useState<number>(450); // Average domestic kWh/month
  const [isBreakdownOpen, setIsBreakdownOpen] = useState(false);

  // 1. Property rates — canonical FY2025 matrix, single call (P0 TRUST, AGENTS.md §5).
  const ratesMatrix = useMemo(() => {
    const zoning =
      category === 'commercial'
        ? 'General Business GB1'
        : category === 'industrial'
          ? 'General Industrial GI1'
          : 'Single Residential 1';
    return SpatialComputationService.coctFY2025(val, zoning);
  }, [val, category]);

  const monthlyRatesZar = Math.round(ratesMatrix.monthlyPropertyRatesZar * 100) / 100;

  // Rebate derived canonically from coctFY2025().exemptValueZar (PBI-044 AC-044-03).
  const rebateZar = Math.round(ratesMatrix.exemptValueZar * 100) / 100;

  // 2. Water Volumetric Calculation
  const monthlyWaterZar = useMemo(() => {
    let cost: number;
    const w = waterKl;
    if (w <= 6) {
      cost = w * COCT_TARIFF_CONFIG.water.step1RateZarPerKl;
    } else if (w <= 10.5) {
      cost =
        6 * COCT_TARIFF_CONFIG.water.step1RateZarPerKl +
        (w - 6) * COCT_TARIFF_CONFIG.water.step2RateZarPerKl;
    } else {
      cost =
        6 * COCT_TARIFF_CONFIG.water.step1RateZarPerKl +
        4.5 * COCT_TARIFF_CONFIG.water.step2RateZarPerKl +
        (w - 10.5) * COCT_TARIFF_CONFIG.water.step3RateZarPerKl;
    }
    return Math.round(cost);
  }, [waterKl]);

  // 3. Sanitation Volumetric Calculation
  const monthlySanitationZar = useMemo(() => {
    const sVolume = waterKl * COCT_TARIFF_CONFIG.sanitation.volumetricPercentage;
    const cost = sVolume * COCT_TARIFF_CONFIG.sanitation.step1RateZarPerKl;
    return Math.round(cost);
  }, [waterKl]);

  // 4. Refuse Monthly Calculation
  const monthlyRefuseZar = Math.round(COCT_TARIFF_CONFIG.refuse.standardBin240LZarMonthly);

  // 5. Electricity Consumption Calculation
  const monthlyElectricityZar = useMemo(() => {
    let cost: number;
    const kwh = electricityKwh;
    if (kwh <= 600) {
      cost = kwh * COCT_TARIFF_CONFIG.electricity.domesticStep1RateZarPerKwh;
    } else {
      cost =
        600 * COCT_TARIFF_CONFIG.electricity.domesticStep1RateZarPerKwh +
        (kwh - 600) * COCT_TARIFF_CONFIG.electricity.domesticStep2RateZarPerKwh;
    }
    return Math.round(cost);
  }, [electricityKwh]);

  // Total Estimated Municipal Bill (ex-VAT)
  const monthlyRatesExVatZar =
    monthlyRatesZar +
    monthlyWaterZar +
    monthlySanitationZar +
    monthlyRefuseZar +
    monthlyElectricityZar;

  // D-25 VAT reconciliation: ex-VAT, computed incl-VAT, and optional published bill total.
  const vat = reconcileVat(monthlyRatesExVatZar, publishedInclVatZar);

  return (
    <div
      className={cn(
        'w-full flex flex-col gap-3 p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-sm text-surface-900 dark:text-surface-100',
        className
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-surface-200 dark:border-surface-800 pb-2.5">
        <div className="flex items-center gap-2">
          <Calculator className="w-5 h-5 text-primary-600" />
          <h4 className="font-semibold text-sm">CoCT Municipal Utility Tariff Estimator</h4>
        </div>
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-xs font-semibold border border-amber-300 dark:border-amber-700/60">
          <AlertTriangle className="w-3 h-3" />
          <span>ESTIMATE · FY 2024/2025</span>
        </div>
      </div>

      {/* Total Monthly Summary Banner */}
      <div className="p-3 bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800/60 rounded-lg flex items-center justify-between">
        <div>
          <span className="text-xs text-primary-700 dark:text-primary-300 font-medium block">
            Estimated Monthly CoCT Municipal Bill
          </span>
          <div className="text-xl font-bold text-primary-900 dark:text-primary-100 font-mono">
            R {monthlyRatesExVatZar.toLocaleString()}{' '}
            <span className="text-xs font-normal text-primary-600 dark:text-primary-400">
              / month (ex-VAT)
            </span>
          </div>
          <div className="text-sm font-bold text-primary-900 dark:text-primary-100 font-mono">
            R {vat.computedInclVatZar.toLocaleString()}{' '}
            <span className="text-xs font-normal text-primary-600 dark:text-primary-400">
              / month (incl. VAT)
            </span>
          </div>
        </div>
        <div className="text-right text-xs text-primary-700 dark:text-primary-300">
          <span className="block font-medium">ERF {erfNumber}</span>
          <span className="font-mono">R {val.toLocaleString()} valuation</span>
        </div>
      </div>

      {/* Cost Distribution Breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="p-2 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700">
          <div className="flex items-center gap-1 text-surface-500 mb-0.5">
            <Home className="w-3.5 h-3.5 text-primary-600" />
            <span>Rates</span>
          </div>
          <span className="font-bold font-mono">R {monthlyRatesZar.toLocaleString()}</span>
        </div>

        <div className="p-2 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700">
          <div className="flex items-center gap-1 text-surface-500 mb-0.5">
            <Droplets className="w-3.5 h-3.5 text-cyan-600" />
            <span>Water & San</span>
          </div>
          <span className="font-bold font-mono">
            R {(monthlyWaterZar + monthlySanitationZar).toLocaleString()}
          </span>
        </div>

        <div className="p-2 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700">
          <div className="flex items-center gap-1 text-surface-500 mb-0.5">
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            <span>Electricity</span>
          </div>
          <span className="font-bold font-mono">R {monthlyElectricityZar.toLocaleString()}</span>
        </div>

        <div className="p-2 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700">
          <div className="flex items-center gap-1 text-surface-500 mb-0.5">
            <Trash2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Refuse</span>
          </div>
          <span className="font-bold font-mono">R {monthlyRefuseZar.toLocaleString()}</span>
        </div>
      </div>

      {/* Interactive Controls */}
      <div className="space-y-3 pt-2 border-t border-surface-200 dark:border-surface-800 text-xs">
        <div>
          <div className="flex justify-between mb-1">
            <label className="font-medium">Monthly Water Consumption (kL)</label>
            <span className="font-mono text-cyan-600 font-semibold">{waterKl} kL / month</span>
          </div>
          <input
            type="range"
            min={4}
            max={40}
            step={1}
            value={waterKl}
            onChange={(e) => setWaterKl(Number(e.target.value))}
            className="w-full accent-cyan-600 cursor-pointer min-h-[44px]"
            aria-label="Water consumption in kilolitres"
          />
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <label className="font-medium">Monthly Electricity Consumption (kWh)</label>
            <span className="font-mono text-amber-600 font-semibold">
              {electricityKwh} kWh / month
            </span>
          </div>
          <input
            type="range"
            min={100}
            max={1200}
            step={25}
            value={electricityKwh}
            onChange={(e) => setElectricityKwh(Number(e.target.value))}
            className="w-full accent-amber-600 cursor-pointer min-h-[44px]"
            aria-label="Electricity consumption in kilowatt hours"
          />
        </div>
      </div>

      {/* Statutory Source Reference Footer */}
      <div className="flex items-center justify-between text-[11px] text-surface-500 pt-1 border-t border-surface-200 dark:border-surface-800">
        <div className="flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>{COCT_TARIFF_CONFIG.source}</span>
        </div>
        <span className="font-mono">Rebate: R {rebateZar.toLocaleString()}</span>
      </div>

      {/* D-25 VAT Reconciliation */}
      <div className="mt-2 p-2 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700 text-[11px] text-surface-500">
        <div className="flex items-center justify-between mb-1">
          <span className="font-bold text-xs">VAT Reconciliation</span>
          {vat.hasDiscrepancy ? (
            <span className="text-xs text-state-error font-bold">⚠ Discrepancy detected</span>
          ) : (
            <span className="text-xs text-state-success font-bold">✓ Consistent</span>
          )}
        </div>
        <div className="flex justify-between text-xs mt-1">
          <span>Ex-VAT:</span>
          <span className="font-mono">R {vat.exVatZar.toLocaleString()}</span>
        </div>
        <div className="flex justify-between text-xs">
          <span>Incl-VAT (×1.15):</span>
          <span className="font-mono">R {vat.computedInclVatZar.toLocaleString()}</span>
        </div>
        {vat.publishedInclVatZar !== null && (
          <div className="flex justify-between text-xs">
            <span>Published bill (incl-VAT):</span>
            <span className="font-mono">R {vat.publishedInclVatZar.toLocaleString()}</span>
          </div>
        )}
        {vat.hasDiscrepancy && (
          <div className="flex justify-between text-xs text-state-error mt-1">
            <span>Discrepancy:</span>
            <span className="font-mono">R {vat.discrepancyZar.toFixed(2)}</span>
          </div>
        )}
        {vat.publishedInclVatZar === null && (
          <p className="mt-1 text-[10px] leading-tight">
            No published bill supplied — incl-VAT is derived, not verified against a City statement.
          </p>
        )}
      </div>
    </div>
  );
};
