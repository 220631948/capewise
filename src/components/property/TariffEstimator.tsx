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
 *   - Apply coctFY2025() statutory residential rates formula:
 *       (Valuation - R450,000 rebate) * 0.006843 / 12 months.
 *   - Estimate water & sanitation volumetric steps per CoCT 2024/2025 tariff book.
 *   - Estimate domestic refuse removal (240L standard bin).
 *   - Estimate electricity step 1 / step 2 domestic consumption.
 *   - Display mandatory non-authoritative ESTIMATE disclaimer.
 *   - Provide interactive consumption sliders.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in RightDetailDrawer Valuation/Tariffs tab or as a standalone
 *   property underwriting tool.
 *
 * KEY ELEMENTS:
 *   - TariffEstimator (main exported component)
 *   - Versioned tariff configuration (CoCT FY2024/2025)
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { Calculator, Droplets, Zap, Trash2, Home, AlertTriangle, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TariffEstimatorProps {
  valuationZar?: number;
  erfNumber?: string;
  category?: 'residential' | 'commercial' | 'industrial';
  className?: string;
}

// CoCT FY2024/2025 Statutory Tariff Constants (Effective 1 July 2024 - 30 June 2025)
export const COCT_TARIFF_CONFIG = {
  fiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  source: 'City of Cape Town Approved Budget & Tariff Book (FY 2024/2025)',
  rates: {
    residentialRateInRand: 0.006843,
    residentialRebateZar: 450000, // R450k statutory rebate (R15k general + R435k residential)
    commercialRateInRand: 0.013686,
    industrialRateInRand: 0.013686,
  },
  water: {
    step1LimitKl: 6, // Step 1 (0 - 6 kl)
    step1RateZarPerKl: 23.36,
    step2LimitKl: 10.5, // Step 2 (6 - 10.5 kl)
    step2RateZarPerKl: 32.41,
    step3LimitKl: 35, // Step 3 (10.5 - 35 kl)
    step3RateZarPerKl: 46.12,
  },
  sanitation: {
    volumetricPercentage: 0.7, // 70% of water consumption billed as sanitation
    step1RateZarPerKl: 19.85,
    step2RateZarPerKl: 28.94,
  },
  refuse: {
    standardBin240LZarMonthly: 174.9, // Standard 240L wheelie bin monthly service
  },
  electricity: {
    domesticStep1LimitKwh: 600,
    domesticStep1RateZarPerKwh: 3.12,
    domesticStep2RateZarPerKwh: 3.98,
  },
};

export const TariffEstimator: React.FC<TariffEstimatorProps> = ({
  valuationZar = 1450000,
  erfNumber = '1029',
  category = 'residential',
  className,
}) => {
  const [val, setVal] = useState<number>(valuationZar);
  const [waterKl, setWaterKl] = useState<number>(12); // Average 4-person household kl/month
  const [electricityKwh, setElectricityKwh] = useState<number>(450); // Average domestic kWh/month
  const [isBreakdownOpen, setIsBreakdownOpen] = useState(false);

  // 1. Property Rates Monthly Calculation
  const monthlyRatesZar = useMemo(() => {
    if (category === 'residential') {
      const taxableVal = Math.max(0, val - COCT_TARIFF_CONFIG.rates.residentialRebateZar);
      return Math.round((taxableVal * COCT_TARIFF_CONFIG.rates.residentialRateInRand) / 12);
    }
    const rateInRand =
      category === 'commercial'
        ? COCT_TARIFF_CONFIG.rates.commercialRateInRand
        : COCT_TARIFF_CONFIG.rates.industrialRateInRand;
    return Math.round((val * rateInRand) / 12);
  }, [val, category]);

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

  // Total Estimated Municipal Bill
  const totalMonthlyZar =
    monthlyRatesZar + monthlyWaterZar + monthlySanitationZar + monthlyRefuseZar + monthlyElectricityZar;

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
            R {totalMonthlyZar.toLocaleString()}{' '}
            <span className="text-xs font-normal text-primary-600 dark:text-primary-400">/ month</span>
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
          <span className="font-bold font-mono">R {(monthlyWaterZar + monthlySanitationZar).toLocaleString()}</span>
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
            <span className="font-mono text-amber-600 font-semibold">{electricityKwh} kWh / month</span>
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
        <span className="font-mono">R450k Rebate Deducted</span>
      </div>
    </div>
  );
};
